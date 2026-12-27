/**
 * Catalogue service — categories, master products, and per-shop offerings
 * (requirements §7, §11–§14).
 *
 * The single most important function here is `assertOnlinePurchasable`. It is
 * the one authority on whether something may be bought online, and it is called
 * on add-to-cart, at checkout, and on every subscription order generation.
 * Nothing bypasses it.
 */
import { normalisePacks, resolvePack, type PackOption } from "@/lib/pack-options";
import { withPackPhotos } from "./pack-photos";
import { newListingStockDefaults } from "@/server/ux-audit/stock-defaults";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { and, asc, desc, eq, getTableColumns, ilike, inArray, isNull, ne, or, sql } from "drizzle-orm";

import {
  conflict,
  forbidden,
  notFound,
  notPurchasableOnline,
  outOfStock,
  validationFailed,
} from "@/lib/errors";
import { likePattern } from "@/lib/like-pattern";
import { MAX_PRICE_PAISE, MIN_PRICE_PAISE } from "@/lib/price-rules";
import { effectiveDescriptions } from "@/lib/product-text";
import { formatStock, hasMilliPrecision, roundStock, stockQuantityProblem, type ProductKind } from "@/lib/stock-quantity";
import { db, type DbClient } from "@/server/db";
import { together } from "@/server/db/together";
import {
  inventoryMovements,
  productCategories,
  productPriceHistory,
  products,
  productLocalNames,
  shopListingDetails,
  shopProducts,
  shops,
  type Department,
  type Product,
  type ProductApprovalStatus,
  type ProductCategory,
  type ShopProduct,
  type UserRole,
} from "@/server/db/schema";
import { AUDIT_ACTIONS, recordAudit } from "./audit";
import { evaluateStockAlerts } from "./inventory-alerts";
import { assertPriceWithinMrp } from "./mrp-governance";
import {
  addCategoryToShop,
  ensureGeneralCategory,
  listProductsVisibleToShop,
  shopCarriesProductCategory,
} from "./product-categories";
import { checkCommissionMilestonesSafely } from "@/server/dealers/commission";
import { registrationListed } from "./shop-membership";
import { normalizeCountry } from "@/server/pmd/normalize/attributes";

/* ------------------------------------------------------------ categories */

/** Category columns anyone may see — not who created the category. */
const publicCategoryColumns = {
  id: productCategories.id,
  department: productCategories.department,
  name: productCategories.name,
  slug: productCategories.slug,
  description: productCategories.description,
  imageUrl: productCategories.imageUrl,
  sortOrder: productCategories.sortOrder,
};

export type PublicCategory = Pick<ProductCategory, keyof typeof publicCategoryColumns>;

/** Active categories, for the public catalogue (GET /api/catalogue). */
export async function listCategories(
  department?: Department,
): Promise<PublicCategory[]> {
  return db
    .select(publicCategoryColumns)
    .from(productCategories)
    .where(
      and(
        eq(productCategories.isActive, true),
        isNull(productCategories.deletedAt),
        department ? eq(productCategories.department, department) : undefined,
      ),
    )
    .orderBy(asc(productCategories.sortOrder), asc(productCategories.name));
}

export async function createCategory(
  input: {
    department: Department;
    name: string;
    description?: string;
    imageUrl?: string;
    sortOrder?: number;
  },
  actor: { id: string; role: "OPERATOR" | "ADMIN" },
): Promise<ProductCategory> {
  const slug = slugify(input.name);
  const existing = await db.query.productCategories.findFirst({
    where: eq(productCategories.slug, slug),
  });
  if (existing) throw conflict("A category with that name already exists.");

  const [category] = await db
    .insert(productCategories)
    .values({ ...input, slug })
    .returning();

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.CATEGORY_CREATED,
    entityType: "product_category",
    entityId: category.id,
    newValue: { name: category.name, department: category.department },
  });
  return category;
}

/* -------------------------------------------------- master catalogue */

/**
 * Master-product columns anyone may see: what is printed on the pack and how
 * it is sold. Not who created or approved it, review notes or stock-alert
 * defaults.
 */
const publicProductColumns = {
  id: products.id,
  categoryId: products.categoryId,
  name: products.name,
  slug: products.slug,
  description: products.description,
  specifications: products.specifications,
  imageUrl: products.imageUrl,
  kind: products.kind,
  variant: products.variant,
  mrpPaise: products.mrpPaise,
  manufacturerName: products.manufacturerName,
  countryOfOrigin: products.countryOfOrigin,
  netQuantity: products.netQuantity,
  netQuantityUnit: products.netQuantityUnit,
  unit: products.unit,
  unitSizeMilli: products.unitSizeMilli,
  subscribable: products.subscribable,
};

export type PublicProduct = Pick<Product, keyof typeof publicProductColumns>;

/** The public master catalogue (GET /api/catalogue), at most 100 per page. */
export async function listProducts(options: {
  department?: Department;
  categoryId?: string;
  subscribableOnly?: boolean;
  /**
   * Defaults to APPROVED — the safe choice for every public/search-facing
   * caller. A product a shop owner creates starts PENDING_APPROVAL and must
   * stay invisible to every OTHER shop's search until an admin publishes it;
   * only the admin approval queue passes "PENDING_APPROVAL" explicitly.
   */
  approvalStatus?: ProductApprovalStatus;
  limit?: number;
  offset?: number;
}): Promise<(PublicProduct & { category: PublicCategory })[]> {
  const rows = await db
    .select({ product: publicProductColumns, category: publicCategoryColumns })
    .from(products)
    .innerJoin(
      productCategories,
      eq(products.categoryId, productCategories.id),
    )
    .where(
      and(
        eq(products.isActive, true),
        isNull(products.deletedAt),
        eq(products.approvalStatus, options.approvalStatus ?? "APPROVED"),
        options.department
          ? eq(productCategories.department, options.department)
          : undefined,
        options.categoryId ? eq(products.categoryId, options.categoryId) : undefined,
        options.subscribableOnly ? eq(products.subscribable, true) : undefined,
      ),
    )
    // Tie-break on id so pages never overlap or skip a product.
    .orderBy(asc(products.name), asc(products.id))
    .limit(Math.min(options.limit ?? 100, 100))
    .offset(options.offset ?? 0);

  return rows.map((r) => ({ ...r.product, category: r.category }));
}

/**
 * The products a shop can add to its catalogue: every APPROVED product in the
 * categories the shop carries (shop_product_categories), including products
 * added to those categories later. The owner still chooses which to stock.
 */
export async function suggestProductsForShop(
  shopId: string,
  options: { query?: string; limit?: number } = {},
): Promise<(Product & { category: ProductCategory })[]> {
  const { products: visible } = await listProductsVisibleToShop(shopId, {
    query: options.query,
    limit: options.limit ?? 200,
  });
  if (visible.length === 0) return [];
  const rows = await db
    .select({ product: products, category: productCategories })
    .from(products)
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .where(inArray(products.id, visible.map((v) => v.id)))
    .orderBy(asc(productCategories.name), asc(products.name));
  return rows.map((r) => ({ ...r.product, category: r.category }));
}

/* --------------------------------------- shop-owner / admin product creation */

export function normaliseProductName(name: string): string {
  return name.toLowerCase().trim().replace(/[^a-z0-9]+/g, " ").trim();
}

/** Classic edit-distance, used only for short product names so O(n·m) is fine. */
export function levenshtein(a: string, b: string): number {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const d: number[][] = Array.from({ length: rows }, (_, i) => [
    i,
    ...Array(cols - 1).fill(0),
  ]);
  for (let j = 1; j < cols; j += 1) d[0][j] = j;

  for (let i = 1; i < rows; i += 1) {
    for (let j = 1; j < cols; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost,
      );
    }
  }
  return d[rows - 1][cols - 1];
}

/**
 * "Check whether a similar/existing product already exists" (product
 * management brief, items 5–6). Two products in the SAME category with
 * near-identical normalised names are almost certainly the same thing typed
 * twice — an exact match is reused outright; a close match is surfaced as a
 * warning rather than silently created or silently blocked.
 */
export async function findSimilarProducts(
  name: string,
  categoryId: string,
  client: DbClient = db,
): Promise<{ exact: Product | null; similar: Product[] }> {
  const target = normaliseProductName(name);
  if (!target) return { exact: null, similar: [] };

  const candidates = await client
    .select()
    .from(products)
    .where(
      and(
        eq(products.categoryId, categoryId),
        isNull(products.deletedAt),
        ne(products.approvalStatus, "REJECTED"),
      ),
    );

  let exact: Product | null = null;
  const similar: Product[] = [];

  for (const candidate of candidates) {
    const candidateName = normaliseProductName(candidate.name);
    if (candidateName === target) {
      exact = candidate;
      continue;
    }
    // Short names tolerate less absolute distance than long ones.
    const threshold = Math.max(1, Math.floor(Math.min(target.length, candidateName.length) * 0.25));
    if (
      levenshtein(target, candidateName) <= threshold ||
      candidateName.includes(target) ||
      target.includes(candidateName)
    ) {
      similar.push(candidate);
    }
  }
  return { exact, similar };
}

export interface CreateProductForShopInput {
  shopId: string;
  /** Defaults to General when omitted. */
  categoryId?: string | null;
  name: string;
  description?: string | null;
  specifications?: string | null;
  subCategory?: string | null;
  unit: string;
  unitSizeMilli?: number;
  subscribable?: boolean;
  imageUrl?: string | null;
  onlinePricePaise?: number | null;
  offlinePricePaise?: number | null;
  onlineSaleEnabled?: boolean;
  offlineSaleEnabled?: boolean;
  isAvailable?: boolean;
  /** Proceed even though a similar product was found (from a prior preview call). */
  confirmDuplicate?: boolean;
  /** Onboarding Phase 2 (WP2): the code the owner scanned, kept on the new product for our team's review. */
  barcode?: string | null;
  /** docs/made-in-india-filter-2026-11: the pack's country of origin ("Made in India" is stored as "India"). */
  countryOfOrigin?: string | null;
  /**
   * docs/flows-v3/wave2.md (flag flow_f13): the manual form asks the owner about an exact name match instead of
   * reusing it silently — 409 { exactMatch } until `duplicateChoice` says USE_EXISTING or ADD_NEW.
   */
  askOnExactMatch?: boolean;
  duplicateChoice?: "USE_EXISTING" | "ADD_NEW";
}

/**
 * Creates a brand-new master product and attaches it to one shop — the
 * function behind both the manual "Create New Product" form and a GOODS Excel
 * row that matches nothing existing.
 *
 * Architecture preserved deliberately: this still writes to `products` (the
 * shared central catalogue) and `shop_products` (the per-shop offering) as two
 * separate rows, exactly like every other product in the system — there is no
 * parallel "shop-owner product" table. What is new is who may create the
 * `products` row and what its initial `approvalStatus` is.
 *
 * @param applyPriceImmediately Whether the submitted price may go live on
 *   `shop_products` directly, or must be withheld pending the shop owner's
 *   approval — computed by the caller via `appliesImmediately()` from
 *   price-requests.ts. Kept as a plain boolean parameter (not imported here)
 *   so this file never depends on price-requests.ts, avoiding a cycle: that
 *   file already imports `updateShopProduct` from here.
 */
export async function createProductForShop(
  input: CreateProductForShopInput,
  actor: { id: string; role: UserRole },
  applyPriceImmediately: boolean,
  client?: DbClient,
): Promise<{
  product: Product;
  shopProduct: ShopProduct;
  reusedExisting: boolean;
  similarWarning: Product[];
}> {
  const name = input.name.trim();
  if (name.length < 2) {
    throw validationFailed("Product name must be at least 2 characters.");
  }
  if (!input.unit.trim()) {
    throw validationFailed("Unit is required.");
  }

  const lookupClient = client ?? db;
  const categoryId = input.categoryId || (await ensureGeneralCategory(lookupClient)).id;
  const category = await lookupClient.query.productCategories.findFirst({
    where: and(
      eq(productCategories.id, categoryId),
      isNull(productCategories.deletedAt),
    ),
  });
  if (!category) throw notFound("Category");
  if (!category.isActive) {
    throw validationFailed(`"${category.name}" is inactive — choose another category.`);
  }
  // Creating a product in a category is an explicit choice, so the shop starts
  // carrying that category (audited) — otherwise its own new listing would be
  // paused straight away. Done just before each write below, so a refused
  // attempt (a likely duplicate) links nothing.
  const carryCategory = (c: DbClient) =>
    addCategoryToShop(
      input.shopId,
      categoryId,
      actor,
      // This flow lists the one product itself, below.
      { reason: "product_created" },
      c,
    );

  validatePricing({
    onlineSaleEnabled: input.onlineSaleEnabled ?? false,
    offlineSaleEnabled: input.offlineSaleEnabled ?? false,
    onlinePricePaise: input.onlinePricePaise,
    offlinePricePaise: input.offlinePricePaise,
  });

  const found = await findSimilarProducts(
    name,
    categoryId,
    lookupClient,
  );
  let { exact } = found;
  const { similar } = found;

  // docs/flows-v3/wave2.md (flag flow_f13): the owner chooses — use the existing product or add a new one.
  if (exact && input.askOnExactMatch && (await (await import("@/server/flows/wave2-rules")).flowOn("flow_f13"))) {
    if (!input.duplicateChoice) {
      throw conflict(`"${exact.name}" already exists in this category. Use the existing product, or add yours as a new one?`, {
        exactMatch: { id: exact.id, name: exact.name },
        choices: ["USE_EXISTING", "ADD_NEW"],
      });
    }
    if (input.duplicateChoice === "ADD_NEW") exact = null;
  }

  // An exact name match in the same category IS this product — reuse it
  // rather than create a duplicate row, exactly as item 5 asks.
  if (exact) {
    await carryCategory(lookupClient);
    const shopProduct = await createShopProduct(
      {
        shopId: input.shopId,
        productId: exact.id,
        description: input.description,
        imageUrl: input.imageUrl,
        onlinePricePaise: applyPriceImmediately ? input.onlinePricePaise : null,
        offlinePricePaise: applyPriceImmediately ? input.offlinePricePaise : null,
        onlineSaleEnabled: applyPriceImmediately
          ? (input.onlineSaleEnabled ?? false)
          : false,
        offlineSaleEnabled: applyPriceImmediately
          ? (input.offlineSaleEnabled ?? false)
          : false,
        isAvailable: input.isAvailable,
      },
      actor as { id: string; role: "SHOP_OWNER" | "OPERATOR" | "ADMIN" },
      lookupClient,
    );
    return {
      product: exact,
      shopProduct,
      reusedExisting: true,
      similarWarning: [],
    };
  }

  if (similar.length > 0 && !input.confirmDuplicate && input.duplicateChoice !== "ADD_NEW") {
    throw conflict(
      `This looks similar to an existing product: ${similar
        .map((p) => p.name)
        .join(", ")}. Resubmit with confirmDuplicate to create it anyway.`,
    );
  }

  const run = async (tx: DbClient) => {
    await carryCategory(tx);
    const [product] = await tx
      .insert(products)
      .values({
        categoryId,
        name,
        slug: uniqueSlug(name),
        description: input.description ?? null,
        specifications: input.specifications ?? null,
        subCategory: input.subCategory ?? null,
        imageUrl: input.imageUrl ?? null,
        unit: input.unit.trim(),
        unitSizeMilli: input.unitSizeMilli ?? 1000,
        subscribable: input.subscribable ?? false,
        // A scanned code goes to the shop-local barcode column (not unique); our team may make it the GTIN on review.
        barcode: input.barcode ?? null,
        countryOfOrigin: normalizeCountry(input.countryOfOrigin)?.name ?? null,
        // A SHOP_OWNER's product must not be discoverable by other shops until
        // an admin publishes it; OPERATOR/ADMIN already hold that trust.
        approvalStatus: actor.role === "SHOP_OWNER" ? "PENDING_APPROVAL" : "APPROVED",
        createdBy: actor.id,
      })
      .returning();

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.GLOBAL_PRODUCT_CREATED,
        entityType: "product",
        entityId: product.id,
        newValue: {
          name: product.name,
          categoryId: product.categoryId,
          approvalStatus: product.approvalStatus,
          shopId: input.shopId,
        },
      },
      tx,
    );

    const [shopProduct] = await tx
      .insert(shopProducts)
      .values({
        shopId: input.shopId,
        productId: product.id,
        description: input.description ?? null,
        imageUrl: input.imageUrl ?? null,
        onlinePricePaise: applyPriceImmediately ? (input.onlinePricePaise ?? null) : null,
        offlinePricePaise: applyPriceImmediately ? (input.offlinePricePaise ?? null) : null,
        onlineSaleEnabled: applyPriceImmediately
          ? (input.onlineSaleEnabled ?? false)
          : false,
        offlineSaleEnabled: applyPriceImmediately
          ? (input.offlineSaleEnabled ?? false)
          : false,
        isActive: true,
        isAvailable: input.isAvailable ?? true,
        // docs/ux-audit-2026-11: no quantity on this path — in stock, quantity optional (switch on).
        ...(await newListingStockDefaults(false)),
      })
      .returning();

    await recordAudit(
      {
        actorId: actor.id,
        actorRole: actor.role,
        action: AUDIT_ACTIONS.PRODUCT_CREATED,
        entityType: "shop_product",
        entityId: shopProduct.id,
        newValue: {
          productId: product.id,
          shopId: input.shopId,
          pending: !applyPriceImmediately,
        },
      },
      tx,
    );

    return { product, shopProduct, reusedExisting: false, similarWarning: similar };
  };

  if (client) return run(client);
  const result = await db.transaction(run);
  // docs/dealer-programme: a growing catalogue may complete the dealer's "verified + catalogue" milestone.
  await checkCommissionMilestonesSafely(input.shopId);
  return result;
}

export async function listPendingProductApprovals(): Promise<
  (Product & { category: ProductCategory; createdByName: string | null })[]
> {
  const rows = await db
    .select({
      product: products,
      category: productCategories,
      createdByName: sql<string | null>`(SELECT name FROM users WHERE users.id = ${products.createdBy})`,
    })
    .from(products)
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .where(eq(products.approvalStatus, "PENDING_APPROVAL"))
    .orderBy(desc(products.createdAt));

  return rows.map((r) => ({ ...r.product, category: r.category, createdByName: r.createdByName }));
}

/** Publishes a shop-owner-created product to the central catalogue. ADMIN only. */
export async function approveProduct(
  productId: string,
  actor: { id: string; role: UserRole },
): Promise<Product> {
  const current = await db.query.products.findFirst({
    where: eq(products.id, productId),
  });
  if (!current) throw notFound("Product");
  if (current.approvalStatus !== "PENDING_APPROVAL") {
    throw conflict("This product has already been decided.");
  }

  const [updated] = await db
    .update(products)
    .set({ approvalStatus: "APPROVED", approvedBy: actor.id, approvedAt: new Date(), rejectionReason: null })
    .where(eq(products.id, productId))
    .returning();

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.PRODUCT_APPROVED,
    entityType: "product",
    entityId: productId,
    previousValue: { approvalStatus: "PENDING_APPROVAL" },
    newValue: { approvalStatus: "APPROVED" },
  });
  return updated;
}

export async function rejectProduct(
  productId: string,
  reason: string,
  actor: { id: string; role: UserRole },
): Promise<Product> {
  const current = await db.query.products.findFirst({
    where: eq(products.id, productId),
  });
  if (!current) throw notFound("Product");
  if (current.approvalStatus !== "PENDING_APPROVAL") {
    throw conflict("This product has already been decided.");
  }

  const [updated] = await db
    .update(products)
    .set({
      approvalStatus: "REJECTED",
      approvedBy: actor.id,
      approvedAt: new Date(),
      rejectionReason: reason,
    })
    .where(eq(products.id, productId))
    .returning();

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.PRODUCT_REJECTED,
    entityType: "product",
    entityId: productId,
    previousValue: { approvalStatus: "PENDING_APPROVAL" },
    newValue: { approvalStatus: "REJECTED", reason },
  });
  return updated;
}

/* ------------------------------------------------ shop-product offerings */

export interface ShopProductDetail extends ShopProduct {
  product: Product;
  category: ProductCategory;
  /**
   * The shop carries this product's category. When false the listing is
   * paused: hidden from customers and not purchasable, but kept intact.
   */
  categoryCarried?: boolean;
}

export async function getShopProduct(
  shopProductId: string,
  client: DbClient = db,
): Promise<ShopProductDetail | undefined> {
  const [row] = await client
    .select({ sp: shopProducts, product: products, category: productCategories })
    .from(shopProducts)
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .where(eq(shopProducts.id, shopProductId))
    .limit(1);

  if (!row) return undefined;
  return { ...row.sp, product: row.product, category: row.category };
}

/** Product counts per shop, for the admin "Shop Product Management" list. */
export async function countProductsByShop(
  shopIds: readonly string[],
): Promise<Record<string, number>> {
  if (shopIds.length === 0) return {};
  const rows = await db
    .select({
      shopId: shopProducts.shopId,
      count: sql<number>`COUNT(*)::int`,
    })
    .from(shopProducts)
    .where(and(inArray(shopProducts.shopId, [...shopIds]), isNull(shopProducts.deletedAt)))
    .groupBy(shopProducts.shopId);

  return Object.fromEntries(rows.map((r) => [r.shopId, r.count]));
}

export async function listShopProducts(
  shopId: string,
  options: { onlineOnly?: boolean } = {},
): Promise<ShopProductDetail[]> {
  const carried = shopCarriesProductCategory(shopProducts.shopId, products.categoryId);
  const rows = await db
    .select({
      sp: shopProducts,
      product: products,
      category: productCategories,
      categoryCarried: sql<boolean>`${carried}`,
    })
    .from(shopProducts)
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .where(
      and(
        eq(shopProducts.shopId, shopId),
        isNull(shopProducts.deletedAt),
        options.onlineOnly
          ? and(
              eq(shopProducts.isActive, true),
              eq(shopProducts.isAvailable, true),
              eq(shopProducts.onlineSaleEnabled, true),
              carried,
            )
          : undefined,
      ),
    )
    .orderBy(asc(productCategories.sortOrder), asc(products.name));

  return rows.map((r) => ({
    ...r.sp,
    product: r.product,
    category: r.category,
    categoryCarried: r.categoryCarried,
  }));
}

export interface UpsertShopProductInput {
  shopId: string;
  productId: string;
  description?: string | null;
  imageUrl?: string | null;
  onlinePricePaise?: number | null;
  offlinePricePaise?: number | null;
  onlineSaleEnabled: boolean;
  offlineSaleEnabled: boolean;
  trackInventory?: boolean;
  onlineStock?: number;
  offlineStock?: number;
  isActive?: boolean;
  isAvailable?: boolean;
}

/**
 * Validates the online/offline pricing rules from §13 before touching the
 * database. The equivalent CHECK constraints are still in place as a backstop —
 * this layer exists to return a friendly message rather than a 500.
 */
function validatePricing(
  input: {
    onlineSaleEnabled: boolean;
    offlineSaleEnabled: boolean;
    onlinePricePaise?: number | null;
    offlinePricePaise?: number | null;
  },
  /** On an edit, the prices the patch sets; a price left as it was is judged only when its channel is on sale. */
  changed: { online: boolean; offline: boolean } = { online: true, offline: true },
): void {
  if (input.onlineSaleEnabled && input.onlinePricePaise == null) {
    throw validationFailed(
      "An online price is required when online selling is enabled.",
    );
  }
  if (input.offlineSaleEnabled && input.offlinePricePaise == null) {
    throw validationFailed(
      "An offline price is required when offline selling is enabled.",
    );
  }
  for (const [label, value, onSale, isChanged] of [
    ["Online price", input.onlinePricePaise, input.onlineSaleEnabled, changed.online],
    ["Offline price", input.offlinePricePaise, input.offlineSaleEnabled, changed.offline],
  ] as const) {
    if (value != null && (!Number.isInteger(value) || value < 0)) {
      throw validationFailed(`${label} must be a whole, non-negative amount.`);
    }
    // A price is at least 1 paisa: a channel on sale at ₹0 gave the product away (TC-CAT-004).
    if (value != null && value < MIN_PRICE_PAISE && (onSale || isChanged)) {
      throw validationFailed(`${label} must be more than ₹0. Leave it empty for no price.`);
    }
    // ₹10 crore used to be accepted as a listing price (TC-FLD-058/059).
    if (value != null && value > MAX_PRICE_PAISE && isChanged) {
      throw validationFailed(`${label} can be at most ₹10,00,000.`);
    }
  }
}

/**
 * D-95: a listing's stock is 0 to 10,00,000 sellable units — whole for a
 * packaged product, up to three decimals for a loose one (2.5 kg).
 */
function assertStockFigures(input: { onlineStock?: number; offlineStock?: number }, kind: ProductKind): void {
  for (const [value, label] of [
    [input.onlineStock, "Online stock"],
    [input.offlineStock, "In-shop stock"],
  ] as const) {
    const problem = value === undefined ? null : stockQuantityProblem(value, kind, label);
    if (problem) throw validationFailed(problem);
  }
}

export async function createShopProduct(
  input: UpsertShopProductInput,
  actor: { id: string; role: "SHOP_OWNER" | "OPERATOR" | "ADMIN" },
  client: DbClient = db,
): Promise<ShopProduct> {
  validatePricing(input);
  // A shop lists only products in the categories it carries.
  const [visibility] = await client
    .select({
      categoryName: productCategories.name,
      kind: products.kind,
      carried: sql<boolean>`${shopCarriesProductCategory(input.shopId, products.categoryId)}`,
    })
    .from(products)
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .where(eq(products.id, input.productId))
    .limit(1);
  if (!visibility) throw notFound("Product");
  if (!visibility.carried) {
    throw validationFailed(
      `This product is in the "${visibility.categoryName}" category, which this shop does not carry. Add the category to the shop first.`,
    );
  }
  assertStockFigures(input, visibility.kind);
  // A selling price above an (enforced) MRP is refused — see mrp-governance.ts.
  await assertPriceWithinMrp(
    input.productId,
    { online: input.onlinePricePaise, offline: input.offlinePricePaise },
    client,
  );

  const duplicate = await client.query.shopProducts.findFirst({
    where: and(
      eq(shopProducts.shopId, input.shopId),
      eq(shopProducts.productId, input.productId),
    ),
  });
  if (duplicate && !duplicate.deletedAt) {
    throw conflict("This product is already in your shop's catalogue.");
  }

  const listing = {
    description: input.description ?? null,
    imageUrl: input.imageUrl ?? null,
    onlinePricePaise: input.onlinePricePaise ?? null,
    offlinePricePaise: input.offlinePricePaise ?? null,
    onlineSaleEnabled: input.onlineSaleEnabled,
    offlineSaleEnabled: input.offlineSaleEnabled,
    trackInventory: input.trackInventory ?? (await newListingStockDefaults(input.onlineStock != null || input.offlineStock != null)).trackInventory ?? true,
    onlineStock: roundStock(input.onlineStock ?? 0),
    offlineStock: roundStock(input.offlineStock ?? 0),
    isActive: input.isActive ?? true,
    isAvailable: input.isAvailable ?? true,
  };

  let created: ShopProduct;
  if (duplicate) {
    // A listing the shop removed earlier is listed again by bringing its row back:
    // (shop, product) is unique even among removed rows, and past orders still
    // point at this row, so it is revived rather than inserted twice.
    const [revived] = await client
      .update(shopProducts)
      .set({ ...listing, deletedAt: null, updatedAt: new Date() })
      .where(and(eq(shopProducts.id, duplicate.id), sql`${shopProducts.deletedAt} IS NOT NULL`))
      .returning();
    if (!revived) throw conflict("This product is already in your shop's catalogue.");
    created = revived;
    // The price trail carries on from the listing's last price.
    for (const [priceType, previous, next] of [
      ["ONLINE", duplicate.onlinePricePaise, revived.onlinePricePaise],
      ["OFFLINE", duplicate.offlinePricePaise, revived.offlinePricePaise],
    ] as const) {
      if (next != null && next !== previous) {
        await client.insert(productPriceHistory).values({
          shopProductId: revived.id,
          priceType,
          previousPricePaise: previous,
          newPricePaise: next,
          changedBy: actor.id,
        });
      }
    }
  } else {
    [created] = await client
      .insert(shopProducts)
      .values({ shopId: input.shopId, productId: input.productId, ...listing })
      .returning();
  }

  await recordAudit(
    {
      actorId: actor.id,
      actorRole: actor.role,
      action: AUDIT_ACTIONS.PRODUCT_CREATED,
      entityType: "shop_product",
      entityId: created.id,
      newValue: {
        onlinePricePaise: created.onlinePricePaise,
        offlinePricePaise: created.offlinePricePaise,
        onlineSaleEnabled: created.onlineSaleEnabled,
        ...(duplicate ? { relisted: true } : {}),
      },
    },
    client,
  );
  // docs/dealer-programme: a growing catalogue may complete the dealer's "verified + catalogue" milestone.
  if (client === db) await checkCommissionMilestonesSafely(created.shopId);
  return created;
}

/**
 * Sets the owner's price for several of their own listings in one go — the
 * inventory page's "Save". The price is the shop's own (online and in-shop
 * alike): the master MRP and every other shop's price are untouched. A
 * listing that had no price yet goes on sale with its first one. All or
 * nothing: one bad row saves none.
 */
export async function setShopPrices(
  shopId: string,
  prices: { shopProductId: string; pricePaise: number }[],
  actor: { id: string; role: "SHOP_OWNER" | "OPERATOR" | "ADMIN" },
): Promise<{ updated: number }> {
  for (const p of prices) {
    if (!Number.isInteger(p.pricePaise) || p.pricePaise <= 0) {
      throw validationFailed("Price must be a number greater than 0.");
    }
    if (p.pricePaise > MAX_PRICE_PAISE) throw validationFailed("A price can be at most ₹10,00,000.");
  }
  if (prices.length === 0) return { updated: 0 };

  return db.transaction(async (tx) => {
    const ids = prices.map((p) => p.shopProductId);
    const owned = await tx
      .select({
        id: shopProducts.id,
        onlinePricePaise: shopProducts.onlinePricePaise,
        offlinePricePaise: shopProducts.offlinePricePaise,
      })
      .from(shopProducts)
      .where(and(inArray(shopProducts.id, ids), eq(shopProducts.shopId, shopId), isNull(shopProducts.deletedAt)));
    if (owned.length !== new Set(ids).size) {
      throw forbidden("You can only change prices of products in your own shop.");
    }
    const unpriced = new Set(
      owned.filter((r) => r.onlinePricePaise == null && r.offlinePricePaise == null).map((r) => r.id),
    );
    for (const p of prices) {
      await updateShopProduct(
        p.shopProductId,
        {
          onlinePricePaise: p.pricePaise,
          offlinePricePaise: p.pricePaise,
          ...(unpriced.has(p.shopProductId) ? { onlineSaleEnabled: true, offlineSaleEnabled: true } : {}),
        },
        actor,
        tx,
      );
    }
    return { updated: prices.length };
  });
}

/**
 * Updates a shop's offering. Price changes are recorded in
 * `product_price_history` inside the same transaction, so the trail can never
 * drift from the current value (§13).
 */
/**
 * @param client Pass the surrounding transaction when this runs as part of a
 *               larger unit of work — the price-approval flow applies an
 *               approved request and closes its batch atomically, so it must
 *               not open a second transaction here.
 */
export async function updateShopProduct(
  shopProductId: string,
  patch: Partial<Omit<UpsertShopProductInput, "shopId" | "productId">>,
  actor: { id: string; role: "SHOP_OWNER" | "OPERATOR" | "ADMIN" },
  client?: DbClient,
  /**
   * The online stock the caller's page showed when it was opened. When given
   * with a new onlineStock, the save is refused if the stock moved since (an
   * order took some): saving 8 over a 10 that an order made 6 lost the sale
   * (TC-SPI-022). Callers that do not send it keep the absolute save.
   */
  options: { expectedOnlineStock?: number } = {},
): Promise<ShopProduct> {
  const run = async (tx: DbClient) => {
    const [current] = await tx
      .select()
      .from(shopProducts)
      .where(eq(shopProducts.id, shopProductId))
      .for("update");
    if (!current) throw notFound("Product");
    if (patch.onlineStock !== undefined || patch.offlineStock !== undefined) {
      const [product] = await tx.select({ kind: products.kind }).from(products).where(eq(products.id, current.productId));
      assertStockFigures(patch, product?.kind ?? "PACKAGED");
      patch = {
        ...patch,
        ...(patch.onlineStock !== undefined ? { onlineStock: roundStock(patch.onlineStock) } : {}),
        ...(patch.offlineStock !== undefined ? { offlineStock: roundStock(patch.offlineStock) } : {}),
      };
    }
    if (
      options.expectedOnlineStock !== undefined &&
      patch.onlineStock !== undefined &&
      current.onlineStock !== roundStock(options.expectedOnlineStock)
    ) {
      throw conflict(
        `Stock changed since you opened this page — it is now ${current.onlineStock}. Check it and save again.`,
        { onlineStock: current.onlineStock },
      );
    }

    const next = {
      onlineSaleEnabled: patch.onlineSaleEnabled ?? current.onlineSaleEnabled,
      offlineSaleEnabled: patch.offlineSaleEnabled ?? current.offlineSaleEnabled,
      onlinePricePaise:
        patch.onlinePricePaise !== undefined
          ? patch.onlinePricePaise
          : current.onlinePricePaise,
      offlinePricePaise:
        patch.offlinePricePaise !== undefined
          ? patch.offlinePricePaise
          : current.offlinePricePaise,
    };
    validatePricing(next, {
      online: patch.onlinePricePaise !== undefined,
      offline: patch.offlinePricePaise !== undefined,
    });
    // Only a price that is actually being changed is checked, so unrelated edits
    // to a listing that already sat above a later-lowered MRP are not blocked.
    await assertPriceWithinMrp(
      current.productId,
      {
        online: patch.onlinePricePaise !== undefined ? next.onlinePricePaise : undefined,
        offline: patch.offlinePricePaise !== undefined ? next.offlinePricePaise : undefined,
      },
      tx,
    );

    const [updated] = await tx
      .update(shopProducts)
      .set({
        ...patch,
        ...next,
        updatedAt: new Date(),
      })
      .where(eq(shopProducts.id, shopProductId))
      .returning();

    // Price history — one row per changed channel.
    const priceChanges: {
      priceType: "ONLINE" | "OFFLINE";
      previous: number | null;
      next: number;
    }[] = [];

    if (
      next.onlinePricePaise != null &&
      next.onlinePricePaise !== current.onlinePricePaise
    ) {
      priceChanges.push({
        priceType: "ONLINE",
        previous: current.onlinePricePaise,
        next: next.onlinePricePaise,
      });
    }
    if (
      next.offlinePricePaise != null &&
      next.offlinePricePaise !== current.offlinePricePaise
    ) {
      priceChanges.push({
        priceType: "OFFLINE",
        previous: current.offlinePricePaise,
        next: next.offlinePricePaise,
      });
    }

    for (const change of priceChanges) {
      await tx.insert(productPriceHistory).values({
        shopProductId,
        priceType: change.priceType,
        previousPricePaise: change.previous,
        newPricePaise: change.next,
        changedBy: actor.id,
      });
      await recordAudit(
        {
          actorId: actor.id,
          actorRole: actor.role,
          action: AUDIT_ACTIONS.PRODUCT_PRICE_CHANGED,
          entityType: "shop_product",
          entityId: shopProductId,
          previousValue: { [change.priceType]: change.previous },
          newValue: { [change.priceType]: change.next },
        },
        tx,
      );
    }

    // A hand-edited stock level is a stock movement like any other: it is written to the
    // ledger and re-checked against the thresholds, so an alert can never lag the balance.
    for (const [channel, before, after] of [
      ["ONLINE", current.onlineStock, updated.onlineStock],
      ["OFFLINE", current.offlineStock, updated.offlineStock],
    ] as const) {
      if (after !== before) {
        await tx.insert(inventoryMovements).values({
          shopProductId,
          channel,
          deltaUnits: roundStock(after - before),
          previousUnits: before,
          newUnits: after,
          reason: "Manual stock update",
          createdBy: actor.id,
        });
      }
    }
    if (updated.onlineStock !== current.onlineStock) await evaluateStockAlerts(shopProductId, tx);

    const availabilityChanged =
      (patch.isAvailable !== undefined &&
        patch.isAvailable !== current.isAvailable) ||
      (patch.isActive !== undefined && patch.isActive !== current.isActive) ||
      next.onlineSaleEnabled !== current.onlineSaleEnabled;

    if (availabilityChanged) {
      await recordAudit(
        {
          actorId: actor.id,
          actorRole: actor.role,
          action: AUDIT_ACTIONS.PRODUCT_AVAILABILITY_CHANGED,
          entityType: "shop_product",
          entityId: shopProductId,
          previousValue: {
            isActive: current.isActive,
            isAvailable: current.isAvailable,
            onlineSaleEnabled: current.onlineSaleEnabled,
          },
          newValue: {
            isActive: updated.isActive,
            isAvailable: updated.isAvailable,
            onlineSaleEnabled: updated.onlineSaleEnabled,
          },
        },
        tx,
      );
    }

    return updated;
  };

  return client ? run(client) : db.transaction(run);
}

/**
 * Removes a product from a shop's catalogue (§9 "remove products").
 * Soft-deletes rather than hard-deletes: past orders reference shop_products
 * via order_items and must keep resolving, so the row stays but stops
 * appearing anywhere it is listed or purchasable.
 */
export async function removeShopProduct(
  shopProductId: string,
  actor: { id: string; role: "SHOP_OWNER" | "OPERATOR" | "ADMIN" },
): Promise<void> {
  const [current] = await db
    .select()
    .from(shopProducts)
    .where(and(eq(shopProducts.id, shopProductId), isNull(shopProducts.deletedAt)));
  if (!current) throw notFound("Product");

  await db
    .update(shopProducts)
    .set({
      deletedAt: new Date(),
      isActive: false,
      isAvailable: false,
      onlineSaleEnabled: false,
      offlineSaleEnabled: false,
      updatedAt: new Date(),
    })
    .where(eq(shopProducts.id, shopProductId));

  await recordAudit({
    actorId: actor.id,
    actorRole: actor.role,
    action: AUDIT_ACTIONS.PRODUCT_AVAILABILITY_CHANGED,
    entityType: "shop_product",
    entityId: shopProductId,
    previousValue: { deletedAt: null },
    newValue: { deletedAt: new Date().toISOString(), removed: true },
  });
}

/* ------------------------------------------------ storefront queries */

export interface StorefrontProduct {
  shopProductId: string;
  productId: string;
  productName: string;
  categoryName: string;
  department: Department;
  unit: string;
  unitSizeMilli: number;
  /** D-95: loose goods can be bought in parts of a unit (250 g of a 1 kg listing). */
  kind: ProductKind;
  imageUrl: string | null;
  onlinePricePaise: number | null;
  offlinePricePaise: number | null;
  onlineSaleEnabled: boolean;
  offlineSaleEnabled: boolean;
  isAvailable: boolean;
  trackInventory: boolean;
  onlineStock: number;
  subscribable: boolean;
  shopId: string;
  shopName: string;
  /** The shop owner's name — the first line of a product card. */
  shopOwnerName: string;
  shopSlug: string;
  shopClassification: "KESARI" | "GREEN" | null;
  /** F8: the product's category (for shop offers). */
  categoryId?: string;
  /** Module 1: the shop's own short description, else the master product's (summarised). */
  shortDescription?: string | null;
  /** The master MRP, for the struck-through MRP and "x% off" on a card (TC-CAT-008). */
  mrpPaise?: number | null;
  /** docs/food-pack-sizes-2026-12: the packs the customer picks from; null = an ordinary listing. */
  packOptions?: PackOption[] | null;
  /** How many photos the product's page shows (the listing's own, else the product's). */
  photoCount?: number;
  /** The product's Hindi and Marathi names, when it has them. */
  nameHi?: string | null;
  nameMr?: string | null;
}

/** The approved photos galleryFor() would show for a listing, counted. */
const galleryCount = sql<number>`(
  SELECT coalesce(nullif(count(*) FILTER (WHERE pi.shop_product_id IS NOT NULL), 0), count(*))::int
    FROM product_images pi
   WHERE pi.product_id = "products"."id" AND pi.moderation_status = 'APPROVED'
     AND (pi.shop_product_id IS NULL OR pi.shop_product_id = "shop_products"."id"))`.mapWith(Number);

interface StorefrontFilters {
  department?: Department;
  categoryId?: string;
  shopId?: string;
  /** Only these shops — e.g. the ones that deliver to the customer (serviceability.ts). */
  shopIds?: readonly string[];
  /** Only this catalogue product — every shop's offer of it (GS-021/022). */
  productId?: string;
  query?: string;
  subscribableOnly?: boolean;
  onlineOnly?: boolean;
  /**
   * docs/search-brand-barcode-favourites-2026-11 (flag brand_barcode_favourites_enabled): a typed word
   * may also match the product's brand name. Callers pass it only while the flag is on.
   */
  matchBrands?: boolean;
  /** Only products of this brand (the brand filter on /search and the /brand/[slug] page). */
  brandId?: string;
  /** docs/ux-audit-2026-11 (A2): also out-of-stock listings (sorted after the buyable ones). */
  includeOutOfStock?: boolean;
  /**
   * docs/shop-one-page-2026-12: the search is inside one shop, so the words are matched against the
   * product only — in "Sarvottam Agarbatti", "agarbatti" must not match every product by shop name.
   */
  productWordsOnly?: boolean;
  /** Only these listings (one page of the shop's list). */
  shopProductIds?: readonly string[];
  /** Only these catalogue products (favourites, barcode matches). */
  productIds?: readonly string[];
  /** docs/made-in-india-filter-2026-11: only products whose country of origin is India (the /search "Made in India" chip). */
  madeInIndia?: boolean;
  /**
   * docs/grocery-supermarket-2026-12: only shops of these types — by their own type or a type they
   * added (shop_added_types). The /grocery storefront passes GROCERY_KIRANA and SUPERMARKET.
   */
  shopTypes?: readonly string[];
}

/**
 * docs/made-in-india-filter-2026-11: the product's declared country of origin (the pack's
 * Legal Metrology label) is India. Accepts the spellings imports and staff edits leave behind —
 * "India", "IN", "IND", "Bharat", "भारत", "Made in India", "Manufactured in India.",
 * "Product of India", "Country of origin: India", "Gujarat, India". A product with no country
 * recorded is not counted ("Assembled in" / "Packed in India" are not "made in" either).
 */
export const madeInIndiaOrigin = sql<boolean>`(
  btrim(regexp_replace(lower(coalesce(${products.countryOfOrigin}, '')), '[^a-z]+', ' ', 'g'))
    ~ '^((made|manufactured|produced) in |(product|produce) of |country of origin )?(india|in|ind|bharat|republic of india)$'
  OR ${products.countryOfOrigin} ~* ',[[:space:]]*india[[:space:].]*$'
  OR btrim(coalesce(${products.countryOfOrigin}, '')) IN ('भारत', 'भारतात', 'भारत में निर्मित', 'भारतात बनलेले'))`;

/** A listing a customer can put in the cart right now (the §14 rule's stock and price half). */
export const storefrontBuyable = sql<boolean>`(${shopProducts.onlineSaleEnabled}
  AND ${shopProducts.onlinePricePaise} IS NOT NULL
  AND ${shopProducts.isAvailable}
  AND (NOT ${shopProducts.trackInventory} OR ${shopProducts.onlineStock} > 0))`;

/** Customers see only Live listings: the customer-side form of listingStatus (src/lib/listing-status.ts). */
export const storefrontLive = sql<boolean>`((${shopProducts.packOptions} IS NOT NULL
  AND NOT ${shopProducts.ownerPaused} AND ${shopProducts.isAvailable})
  OR (NOT ${shopProducts.ownerPaused}
  AND (NOT ${shopProducts.onlineSaleEnabled} OR ${shopProducts.isAvailable})
  AND (${shopProducts.onlinePricePaise} IS NOT NULL OR ${shopProducts.offlinePricePaise} IS NOT NULL)
  AND (${shopProducts.onlineSaleEnabled} OR ${shopProducts.offlineSaleEnabled})
  AND (NOT ${shopProducts.trackInventory}
       OR CASE WHEN ${shopProducts.onlineSaleEnabled} THEN ${shopProducts.onlineStock} > 0 ELSE ${shopProducts.offlineStock} > 0 END)))`;

/**
 * docs/ux-audit-2026-11 (A2): storefrontLive without its stock half — a listing that is live
 * except that its tracked stock has run out. Shown greyed with "Notify me" while rule
 * uxAudit2026.showOutOfStock is on (callers pass `includeOutOfStock`).
 */
const storefrontLiveAnyStock = sql<boolean>`(NOT ${shopProducts.ownerPaused}
  AND (${shopProducts.packOptions} IS NOT NULL
    OR ((${shopProducts.onlinePricePaise} IS NOT NULL OR ${shopProducts.offlinePricePaise} IS NOT NULL)
      AND (${shopProducts.onlineSaleEnabled} OR ${shopProducts.offlineSaleEnabled}))))`;

/** What makes a listing visible to customers, plus the caller's filters. */
function storefrontConditions(options: StorefrontFilters) {
  const conditions = [
    eq(shops.status, "APPROVED"),
    isNull(shops.deletedAt),
    registrationListed, // 0210: an expired registration's listings are not shown
    eq(shopProducts.isActive, true),
    isNull(shopProducts.deletedAt),
    eq(products.isActive, true),
    // A listing is on sale only while its shop carries the product's category.
    shopCarriesProductCategory(shopProducts.shopId, products.categoryId),
    options.includeOutOfStock ? storefrontLiveAnyStock : storefrontLive,
  ];

  if (options.department) {
    conditions.push(eq(productCategories.department, options.department));
  }
  if (options.categoryId) {
    conditions.push(eq(products.categoryId, options.categoryId));
  }
  if (options.shopId) conditions.push(eq(shopProducts.shopId, options.shopId));
  if (options.shopIds) conditions.push(inArray(shopProducts.shopId, [...options.shopIds]));
  if (options.productId) conditions.push(eq(shopProducts.productId, options.productId));
  if (options.productIds) conditions.push(inArray(shopProducts.productId, [...options.productIds]));
  if (options.shopProductIds) conditions.push(inArray(shopProducts.id, [...options.shopProductIds]));
  if (options.brandId) conditions.push(eq(products.brandId, options.brandId));
  if (options.madeInIndia) conditions.push(madeInIndiaOrigin);
  if (options.shopTypes && options.shopTypes.length) {
    const types = sql.join(options.shopTypes.map((t) => sql`${t}`), sql`, `);
    conditions.push(
      sql`("shops"."shop_type"::text IN (${types})
        OR EXISTS (SELECT 1 FROM shop_added_types sat WHERE sat.shop_id = "shops"."id" AND sat.shop_type_key IN (${types})))`,
    );
  }
  if (options.subscribableOnly) conditions.push(eq(products.subscribable, true));
  if (options.onlineOnly) {
    conditions.push(eq(shopProducts.onlineSaleEnabled, true));
  }
  if (options.query) {
    // Every word must match something — product, category, shop, owner or area — in any order,
    // so "badam milk agtci" finds Badam Milk at Agtci. A 6-digit PIN code matches the shop's PIN.
    const words = options.query.split(/\s+/).filter(Boolean).slice(0, 6);
    for (const word of words) {
      const term = likePattern(word);
      conditions.push(
        or(
          ilike(products.name, term),
          ilike(productCategories.name, term),
          ...(options.productWordsOnly
            ? []
            : [ilike(shops.name, term), ilike(shops.ownerName, term), ilike(shops.area, term), eq(shops.pincode, word)]),
          // docs/puja-samagri-2026-11: Hindi / Marathi names and synonyms ("kapur" finds camphor, "मोमबत्ती" candles).
          sql`EXISTS (SELECT 1 FROM product_local_names pln WHERE pln.product_id = "products"."id" AND pln.search_text ILIKE ${term})`,
          // docs/search-brand-barcode-favourites-2026-11: "amul" finds every Amul product (flag on only).
          ...(options.matchBrands
            ? [sql`EXISTS (SELECT 1 FROM brands b WHERE b.id = "products"."brand_id" AND b.deleted_at IS NULL AND b.is_active AND b.name ILIKE ${term})`]
            : []),
        )!,
      );
    }
  }
  return conditions;
}

/**
 * The categories a shop's storefront lists, in catalogue order, with how many
 * products each has. The shop page shows one category at a time from this, so
 * a category beyond the first 100 products still gets its tab (TC-CAT-050).
 */
export async function listStorefrontCategories(shopId: string, options: { includeOutOfStock?: boolean } = {}): Promise<{ categoryId: string; categoryName: string; count: number }[]> {
  const rows = await db
    .select({
      categoryId: productCategories.id,
      categoryName: productCategories.name,
      count: sql<number>`count(*)::int`.mapWith(Number),
    })
    .from(shopProducts)
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .innerJoin(shops, eq(shopProducts.shopId, shops.id))
    .where(and(...storefrontConditions({ shopId, includeOutOfStock: options.includeOutOfStock })))
    .groupBy(productCategories.id, productCategories.name, productCategories.sortOrder)
    .orderBy(asc(productCategories.sortOrder), asc(productCategories.name));
  return rows;
}

/**
 * docs/grocery-supermarket-2026-12: live listings per product category for the given filters —
 * the counts on the /grocery section tiles ("24 items near you"), in one grouped query.
 */
export async function countStorefrontByCategory(options: StorefrontFilters): Promise<Map<string, number>> {
  if (options.shopIds && options.shopIds.length === 0) return new Map();
  const rows = await db
    .select({ categoryId: products.categoryId, count: sql<number>`count(*)::int`.mapWith(Number) })
    .from(shopProducts)
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .innerJoin(shops, eq(shopProducts.shopId, shops.id))
    .where(and(...storefrontConditions(options)))
    .groupBy(products.categoryId);
  return new Map(rows.map((r) => [r.categoryId, r.count]));
}

/**
 * docs/seo-2026-12: the shops, products and departments with a live listing, for /sitemap.xml —
 * exactly what the storefront shows. `updatedAt` is the latest change to a page's listings.
 */
export async function listStorefrontPages(limit: number) {
  const live = and(...storefrontConditions({}));
  const changed = sql<Date>`max(${shopProducts.updatedAt})`.mapWith(shopProducts.updatedAt);
  const [shopRows, productRows, departmentRows] = await Promise.all([
    db
      .select({ slug: shops.slug, updatedAt: changed })
      .from(shopProducts)
      .innerJoin(products, eq(shopProducts.productId, products.id))
      .innerJoin(shops, eq(shopProducts.shopId, shops.id))
      .where(live)
      .groupBy(shops.slug)
      .orderBy(asc(shops.slug)),
    db
      .select({ id: products.id, updatedAt: changed })
      .from(shopProducts)
      .innerJoin(products, eq(shopProducts.productId, products.id))
      .innerJoin(shops, eq(shopProducts.shopId, shops.id))
      .where(live)
      .groupBy(products.id)
      .orderBy(asc(products.id))
      .limit(limit),
    db
      .selectDistinct({ department: productCategories.department })
      .from(shopProducts)
      .innerJoin(products, eq(shopProducts.productId, products.id))
      .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
      .innerJoin(shops, eq(shopProducts.shopId, shops.id))
      .where(live),
  ]);
  return { shops: shopRows, products: productRows, departments: departmentRows.map((d) => d.department as string) };
}

/** How many live listings match the filters (the result count and pager of /grocery). */
export async function countStorefrontProducts(options: StorefrontFilters): Promise<number> {
  if (options.shopIds && options.shopIds.length === 0) return 0;
  if (options.productIds && options.productIds.length === 0) return 0;
  const [row] = await db
    .select({ n: sql<number>`count(*)::int`.mapWith(Number) })
    .from(shopProducts)
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .innerJoin(shops, eq(shopProducts.shopId, shops.id))
    .where(and(...storefrontConditions(options)));
  return row?.n ?? 0;
}

/**
 * Products as customers browse them, joined across every approved shop.
 *
 * Only APPROVED shops and active offerings are included, so an unapproved
 * shop's catalogue can never leak into public listings (§8, §15).
 */
export async function listStorefrontProducts(
  options: StorefrontFilters & {
    limit?: number;
    offset?: number;
  },
): Promise<StorefrontProduct[]> {
  if (options.shopIds && options.shopIds.length === 0) return [];
  if (options.productIds && options.productIds.length === 0) return [];
  const conditions = storefrontConditions(options);

  const rows = await db
    .select({
      sp: shopProducts,
      product: products,
      category: productCategories,
      shop: shops,
      shopMrpPaise: shopListingDetails.mrpPaise,
      photoCount: galleryCount,
      nameHi: productLocalNames.nameHi,
      nameMr: productLocalNames.nameMr,
    })
    .from(shopProducts)
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .innerJoin(shops, eq(shopProducts.shopId, shops.id))
    .leftJoin(shopListingDetails, eq(shopListingDetails.shopProductId, shopProducts.id))
    .leftJoin(productLocalNames, eq(productLocalNames.productId, products.id))
    .where(and(...conditions))
    // Buyable listings first, then the catalogue order (TC-SPI-023: an
    // out-of-stock row came before buyable ones); the listing id breaks ties
    // so pages never repeat or skip a product.
    .orderBy(
      desc(storefrontBuyable),
      asc(productCategories.sortOrder),
      asc(products.name),
      asc(shopProducts.id),
    )
    .limit(Math.min(options.limit ?? 24, 100))
    .offset(options.offset ?? 0);

  // docs/ux-audit-2026-11 (A8): the owner's personal name is not a customer heading.
  const hideOwner = (await uxAuditFlags()).hideInternalLabels;
  return withPackPhotos(rows.map((r) => ({
    shopProductId: r.sp.id,
    productId: r.product.id,
    productName: r.product.name,
    categoryName: r.category.name,
    categoryId: r.category.id,
    department: r.category.department,
    unit: r.product.unit,
    unitSizeMilli: r.product.unitSizeMilli,
    kind: r.product.kind,
    imageUrl: r.sp.imageUrl ?? r.product.imageUrl,
    onlinePricePaise: r.sp.onlinePricePaise,
    offlinePricePaise: r.sp.offlinePricePaise,
    onlineSaleEnabled: r.sp.onlineSaleEnabled,
    offlineSaleEnabled: r.sp.offlineSaleEnabled,
    isAvailable: r.sp.isAvailable,
    trackInventory: r.sp.trackInventory,
    onlineStock: r.sp.onlineStock,
    subscribable: r.product.subscribable,
    shopId: r.shop.id,
    shopName: r.shop.name,
    shopOwnerName: hideOwner ? "" : r.shop.ownerName,
    shopSlug: r.shop.slug,
    shopClassification: r.shop.classification,
    shortDescription: effectiveDescriptions(r.sp, r.product.description).shortDescription,
    // A shop's own MRP applies to that shop only.
    mrpPaise: r.shopMrpPaise ?? r.product.mrpPaise,
    packOptions: normalisePacks(r.sp.packOptions),
    photoCount: r.photoCount,
    nameHi: r.nameHi,
    nameMr: r.nameMr,
  })));
}

/**
 * docs/shop-one-page-2026-12: every live listing of one shop (or of /grocery's shops), with only what filtering and sorting
 * need, in the shop's order (category, then name). The cards themselves are loaded a screenful at a time.
 */
export async function listStorefrontIndex(
  options: Pick<StorefrontFilters, "query" | "matchBrands" | "includeOutOfStock" | "shopId" | "shopIds" | "shopTypes" | "productWordsOnly"> & { limit?: number },
) {
  if (options.shopIds && options.shopIds.length === 0) return [];
  const rows = db
    .select({
      shopProductId: shopProducts.id,
      shopId: shopProducts.shopId,
      productId: products.id,
      name: products.name,
      categoryId: productCategories.id,
      categoryName: productCategories.name,
      onlinePricePaise: shopProducts.onlinePricePaise,
      offlinePricePaise: shopProducts.offlinePricePaise,
      packOptions: shopProducts.packOptions,
      mrpPaise: sql<number | null>`coalesce(${shopListingDetails.mrpPaise}, ${products.mrpPaise})`.mapWith(Number),
      buyable: storefrontBuyable,
      searchText: productLocalNames.searchText,
    })
    .from(shopProducts)
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
    .innerJoin(shops, eq(shopProducts.shopId, shops.id))
    .leftJoin(shopListingDetails, eq(shopListingDetails.shopProductId, shopProducts.id))
    .leftJoin(productLocalNames, eq(productLocalNames.productId, products.id))
    .where(and(...storefrontConditions(options)))
    .orderBy(asc(productCategories.sortOrder), asc(productCategories.name), asc(products.name), asc(shopProducts.id));
  return options.limit ? rows.limit(options.limit) : rows;
}

/** The best offer of one catalogue product, and how many shops list it (favourites, barcode search). */
export interface LowestOffer {
  productId: string;
  shopProductId: string;
  shopId: string;
  shopName: string;
  shopSlug: string;
  onlinePricePaise: number | null;
  offlinePricePaise: number | null;
  /** In the cart right now: online, priced, available and in stock. */
  buyable: boolean;
  /** Shops listing it (Live), within `shopIds` when given. */
  shopCount: number;
}

/**
 * docs/search-brand-barcode-favourites-2026-11: for each product, the cheapest buyable Live listing
 * (else the cheapest Live one) and the number of shops listing it — two queries for any number of
 * products. `shopIds` limits it to the shops that deliver to the customer.
 */
export async function lowestOffersForProducts(
  productIds: readonly string[],
  options: { shopIds?: readonly string[] } = {},
): Promise<Map<string, LowestOffer>> {
  const out = new Map<string, LowestOffer>();
  const ids = [...new Set(productIds)];
  if (ids.length === 0 || (options.shopIds && options.shopIds.length === 0)) return out;
  const where = and(...storefrontConditions({ productIds: ids, shopIds: options.shopIds }));
  const [best, counts] = await Promise.all([
    db
      .selectDistinctOn([shopProducts.productId], {
        productId: shopProducts.productId,
        shopProductId: shopProducts.id,
        shopId: shops.id,
        shopName: shops.name,
        shopSlug: shops.slug,
        onlinePricePaise: shopProducts.onlinePricePaise,
        offlinePricePaise: shopProducts.offlinePricePaise,
        buyable: storefrontBuyable,
      })
      .from(shopProducts)
      .innerJoin(products, eq(shopProducts.productId, products.id))
      .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
      .innerJoin(shops, eq(shopProducts.shopId, shops.id))
      .where(where)
      .orderBy(
        shopProducts.productId,
        desc(storefrontBuyable),
        sql`${shopProducts.onlinePricePaise} ASC NULLS LAST`,
        sql`${shopProducts.offlinePricePaise} ASC NULLS LAST`,
        asc(shopProducts.id),
      ),
    db
      .select({ productId: shopProducts.productId, shopCount: sql<number>`count(distinct ${shopProducts.shopId})::int`.mapWith(Number) })
      .from(shopProducts)
      .innerJoin(products, eq(shopProducts.productId, products.id))
      .innerJoin(productCategories, eq(products.categoryId, productCategories.id))
      .innerJoin(shops, eq(shopProducts.shopId, shops.id))
      .where(where)
      .groupBy(shopProducts.productId),
  ]);
  const countOf = new Map(counts.map((c) => [c.productId, c.shopCount]));
  for (const row of best) {
    out.set(row.productId, { ...row, buyable: Boolean(row.buyable), shopCount: countOf.get(row.productId) ?? 1 });
  }
  return out;
}

/* ------------------------------------------- online purchasability rules */

export interface PurchasabilityContext {
  shopStatus: string;
  isActive: boolean;
  isAvailable: boolean;
  onlineSaleEnabled: boolean;
  onlinePricePaise: number | null;
  trackInventory: boolean;
  onlineStock: number;
}

/**
 * docs/food-pack-sizes-2026-12: a listing as one of its packs. For a listing that sells in
 * packs, the pack's price and In stock flag stand in for the listing's (stock is not counted);
 * an ordinary listing comes back unchanged. Every purchasability check and price read goes
 * through this, so the cart, checkout and product card agree on what a pack costs.
 */
export function listingForPack<
  T extends { packOptions?: unknown; isActive: boolean; isAvailable: boolean; onlineSaleEnabled: boolean; onlinePricePaise: number | null; trackInventory: boolean; onlineStock: number },
>(sp: T, packKey: string | null | undefined): T & { pack: PackOption | null } {
  const packs = normalisePacks(sp.packOptions);
  if (!packs) return { ...sp, pack: null };
  const pack = resolvePack(packs, packKey);
  if (!pack) {
    // A pack the shop no longer sells: the line stays in the cart, flagged.
    return { ...sp, pack: null, isAvailable: false };
  }
  return {
    ...sp,
    pack,
    onlinePricePaise: pack.pricePaise,
    onlineSaleEnabled: sp.onlineSaleEnabled && pack.pricePaise != null,
    isAvailable: sp.isAvailable && pack.inStock,
    trackInventory: false,
  };
}

/**
 * The §14 rule, expressed once.
 *
 * `requiredUnits` is in sellable units (parts of one for loose goods, D-95).
 * Throws a specific, customer-readable error rather than a generic denial so
 * the UI can explain exactly why (§53).
 */
export function assertOnlinePurchasable(
  ctx: PurchasabilityContext,
  requiredUnits = 1,
): void {
  if (ctx.shopStatus !== "APPROVED") {
    throw notPurchasableOnline("This shop is not currently accepting orders.");
  }
  if (!ctx.isActive) {
    throw notPurchasableOnline("This product is no longer available.");
  }
  if (!ctx.onlineSaleEnabled) {
    throw notPurchasableOnline(
      "This product is currently available only at the physical shop.",
    );
  }
  if (ctx.onlinePricePaise == null) {
    throw notPurchasableOnline(
      "This product is not priced for online sale yet.",
    );
  }
  if (!ctx.isAvailable) {
    throw outOfStock("This product is currently unavailable online.");
  }
  if (ctx.trackInventory && ctx.onlineStock < requiredUnits) {
    throw outOfStock(
      ctx.onlineStock <= 0
        ? "This product is currently unavailable online."
        : `Only ${formatStock(ctx.onlineStock)} left in stock.`,
    );
  }
}

/** Non-throwing variant for list rendering. */
export function isOnlinePurchasable(
  ctx: PurchasabilityContext,
  requiredUnits = 1,
): boolean {
  try {
    assertOnlinePurchasable(ctx, requiredUnits);
    return true;
  } catch {
    return false;
  }
}

/**
 * Loads a shop product together with its shop status and asserts it can be
 * bought online right now. Returns the row and its authoritative online price —
 * callers must use this price, never one supplied by the client (§47).
 */
export async function loadPurchasableShopProduct(
  shopProductId: string,
  requiredUnits: number,
  client: DbClient = db,
  /** docs/food-pack-sizes-2026-12: the cart line's pack ("" = the default pack). */
  packKey = "",
): Promise<{
  shopProduct: ShopProduct;
  product: Product;
  shopId: string;
  unitPricePaise: number;
  /** The pack bought, when the listing sells in packs. */
  pack: PackOption | null;
}> {
  const [row] = await client
    .select({
      sp: shopProducts,
      product: products,
      shopStatus: shops.status,
      categoryCarried: sql<boolean>`${shopCarriesProductCategory(shopProducts.shopId, products.categoryId)}`,
    })
    .from(shopProducts)
    .innerJoin(products, eq(shopProducts.productId, products.id))
    .innerJoin(shops, eq(shopProducts.shopId, shops.id))
    .where(eq(shopProducts.id, shopProductId))
    .limit(1);

  if (!row) throw notFound("Product");
  if (!row.categoryCarried) {
    throw notPurchasableOnline("This shop is not offering this product right now.");
  }

  const sp = listingForPack(row.sp, packKey);
  if (normalisePacks(row.sp.packOptions) && !sp.pack) {
    throw notPurchasableOnline("This pack size is no longer sold — choose another.");
  }
  if (sp.pack && sp.pack.pricePaise == null) {
    throw notPurchasableOnline(`The ${sp.pack.label} pack is not priced yet.`);
  }
  if (sp.pack && !sp.pack.inStock) {
    throw outOfStock(`The ${sp.pack.label} pack is out of stock.`);
  }
  assertOnlinePurchasable(
    {
      shopStatus: row.shopStatus,
      isActive: sp.isActive,
      isAvailable: sp.isAvailable,
      onlineSaleEnabled: sp.onlineSaleEnabled,
      onlinePricePaise: sp.onlinePricePaise,
      trackInventory: sp.trackInventory,
      onlineStock: sp.onlineStock,
    },
    requiredUnits,
  );

  return {
    shopProduct: row.sp,
    product: row.product,
    shopId: row.sp.shopId,
    // Non-null: assertOnlinePurchasable already rejected a null price.
    unitPricePaise: sp.onlinePricePaise!,
    pack: sp.pack,
  };
}

/* -------------------------------------------------------------- stock */

/**
 * Decrements online stock and appends to the movement ledger.
 * Uses a conditional UPDATE so two concurrent orders cannot both consume the
 * last unit — if the guard fails, no rows are updated and we raise.
 */
export async function consumeOnlineStock(
  shopProductId: string,
  units: number,
  reason: string,
  client: DbClient,
  orderId?: string,
): Promise<void> {
  units = roundStock(units);
  // One round trip in the usual case: the guarded UPDATE also hands back the
  // stock it started from. The row is read only when nothing was updated, to
  // tell "not found", "not tracked" and "out of stock" apart.
  const [updated] = await client
    .update(shopProducts)
    .set({
      onlineStock: sql`${shopProducts.onlineStock} - ${units}`,
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(shopProducts.id, shopProductId),
        eq(shopProducts.trackInventory, true),
        sql`${shopProducts.onlineStock} >= ${units}`,
      ),
    )
    .returning({
      onlineStock: shopProducts.onlineStock,
      previousStock: sql`${shopProducts.onlineStock} + ${units}`.mapWith(shopProducts.onlineStock),
    });

  if (!updated) {
    const [current] = await client
      .select({ trackInventory: shopProducts.trackInventory })
      .from(shopProducts)
      .where(eq(shopProducts.id, shopProductId));
    if (!current) throw notFound("Product");
    if (!current.trackInventory) return;
    throw outOfStock("This product is currently unavailable online.");
  }

  // The ledger row (started first) and the alert check go out together, one
  // round trip. Inside the caller's transaction, so an alert can never outlive
  // a rolled-back order.
  await together([
    client.insert(inventoryMovements).values({
      shopProductId,
      channel: "ONLINE",
      deltaUnits: -units,
      previousUnits: updated.previousStock,
      newUnits: updated.onlineStock,
      reason,
      orderId: orderId ?? null,
    }).execute(),
    evaluateStockAlerts(shopProductId, client),
  ]);
}

/**
 * `client` lets a caller compose this into an already-open transaction (e.g.
 * cancelOrder's restock-on-cancel, DEF-01) instead of opening a nested one —
 * same optional-client shape as consumeOnlineStock and applyWalletMutation.
 * Omit it for the original standalone behaviour (a shop owner manually
 * receiving stock).
 */
export async function restockOnline(
  shopProductId: string,
  units: number,
  reason: string,
  /** null = the system (e.g. an automatic cancellation). */
  actorId: string | null,
  client?: DbClient,
  /** The order the goods come back from (a return, TC-SPI-020): the stock ledger records a SALE_RETURN of it. */
  orderId?: string | null,
): Promise<ShopProduct> {
  // Whole units for packaged goods; a loose good's part of a unit comes back as it went (D-95).
  if (!hasMilliPrecision(units) || units <= 0) {
    throw validationFailed("Restock quantity must be more than 0, with at most 3 decimals.");
  }
  units = roundStock(units);
  const run = async (tx: DbClient): Promise<ShopProduct> => {
    // The UPDATE locks the row; RETURNING gives the stock it started from.
    const [row] = await tx
      .update(shopProducts)
      .set({
        onlineStock: sql`${shopProducts.onlineStock} + ${units}`,
        updatedAt: new Date(),
      })
      .where(eq(shopProducts.id, shopProductId))
      .returning({
        ...getTableColumns(shopProducts),
        previousStock: sql`${shopProducts.onlineStock} - ${units}`.mapWith(shopProducts.onlineStock),
      });
    if (!row) throw notFound("Product");
    const { previousStock, ...updated } = row;

    // The ledger row (started first) and the alert check go out together, one
    // round trip. The check resolves any open LOW_STOCK/OUT_OF_STOCK alert and
    // flips the line back to available — §17's replenishment path.
    await together([
      tx.insert(inventoryMovements).values({
        shopProductId,
        channel: "ONLINE",
        deltaUnits: units,
        previousUnits: previousStock,
        newUnits: updated.onlineStock,
        reason,
        createdBy: actorId,
        ...(orderId ? { orderId } : {}),
      }).execute(),
      evaluateStockAlerts(shopProductId, tx),
    ]);
    return updated;
  };
  return client ? run(client) : db.transaction(run);
}

/* ------------------------------------------------------------- helpers */

export function slugify(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Appends a short random suffix so slugs stay unique across shops. */
export function uniqueSlug(value: string): string {
  return `${slugify(value)}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Guard used by shop-owner routes: block editing another shop's product. */
export async function assertShopProductBelongsToShop(
  shopProductId: string,
  shopId: string,
): Promise<void> {
  const row = await db.query.shopProducts.findFirst({
    where: eq(shopProducts.id, shopProductId),
    columns: { shopId: true },
  });
  if (!row) throw notFound("Product");
  if (row.shopId !== shopId) {
    throw forbidden("This product does not belong to your shop.");
  }
}
