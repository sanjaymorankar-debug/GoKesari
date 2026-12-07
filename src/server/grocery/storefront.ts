/**
 * Grocery & Supermarket storefront (docs/grocery-supermarket-2026-12, flag grocery_sections_enabled).
 *
 * The 33 sections (src/lib/grocery/sections.ts) are product categories seeded by migration 0247.
 * This module finds each section's category row, counts what grocery and supermarket shops list
 * in each, and loads a section's products or a search's results for /grocery.
 */
import { and, inArray, isNull, or, sql } from "drizzle-orm";

import { GROCERY_SECTIONS, GROCERY_SHOP_TYPES, grocerySectionForCategory, type GrocerySection } from "@/lib/grocery/sections";
import { db } from "@/server/db";
import { productCategories } from "@/server/db/schema";
import { countStorefrontByCategory, countStorefrontProducts, listStorefrontProducts, type StorefrontProduct } from "@/server/services/catalogue";

export interface GrocerySectionRow extends GrocerySection {
  /** The product category the section resolves to; null when 0247 has not run on this database. */
  categoryId: string | null;
  /** Live listings in it from the shops in scope (nearby shops, or every grocery shop). */
  count: number;
}

/** Section → category id. By the seeded slug, else the live category of the same name 0247 reused. */
export async function resolveGrocerySectionCategories(): Promise<Map<string, string>> {
  const slugs = GROCERY_SECTIONS.map((s) => s.slug);
  const names = GROCERY_SECTIONS.flatMap((s) => [s.en.toLowerCase(), `${s.en.toLowerCase()} (grocery)`]);
  const rows = await db
    .select({ id: productCategories.id, slug: productCategories.slug, name: productCategories.name, isActive: productCategories.isActive, createdAt: productCategories.createdAt })
    .from(productCategories)
    .where(
      and(
        isNull(productCategories.deletedAt),
        or(inArray(productCategories.slug, slugs), inArray(sql`lower(${productCategories.name})`, names)),
      ),
    );
  const out = new Map<string, string>();
  // A seeded slug wins; then an active same-name category, oldest first (as 0247 picks it).
  const ordered = [...rows].sort((a, b) => {
    const seeded = Number(slugs.includes(b.slug)) - Number(slugs.includes(a.slug));
    if (seeded) return seeded;
    const active = Number(b.isActive) - Number(a.isActive);
    return active || a.createdAt.getTime() - b.createdAt.getTime();
  });
  for (const row of ordered) {
    const section = grocerySectionForCategory(row);
    if (section && !out.has(section.slug)) out.set(section.slug, row.id);
  }
  return out;
}

type Scope = { shopIds: readonly string[] | null };

function scopeFilters(scope: Scope) {
  return { shopTypes: GROCERY_SHOP_TYPES, ...(scope.shopIds ? { shopIds: scope.shopIds } : {}) };
}

/** Every section with its category and its count of live listings in scope. */
export async function listGrocerySections(scope: Scope): Promise<GrocerySectionRow[]> {
  const [categories, counts] = await Promise.all([
    resolveGrocerySectionCategories(),
    countStorefrontByCategory(scopeFilters(scope)),
  ]);
  return GROCERY_SECTIONS.map((s) => {
    const categoryId = categories.get(s.slug) ?? null;
    return { ...s, categoryId, count: categoryId ? (counts.get(categoryId) ?? 0) : 0 };
  });
}

/** One page of a section's products, or of a search across every section, plus the total. */
export async function listGroceryProducts(
  scope: Scope & { categoryId?: string | null; query?: string | null; limit: number; offset: number; includeOutOfStock?: boolean },
): Promise<{ items: StorefrontProduct[]; total: number }> {
  const filters = {
    ...scopeFilters(scope),
    ...(scope.categoryId ? { categoryId: scope.categoryId } : {}),
    ...(scope.query ? { query: scope.query } : {}),
    includeOutOfStock: scope.includeOutOfStock,
  };
  const [items, total] = await Promise.all([
    listStorefrontProducts({ ...filters, limit: scope.limit, offset: scope.offset }),
    countStorefrontProducts(filters),
  ]);
  return { items, total };
}
