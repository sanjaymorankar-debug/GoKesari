/**
 * The plain "All products" pages of a shop (docs/seo-2026-12): the shop page sends its first
 * BROWSE_CHUNK products and loads the rest as the customer scrolls, which search engines do not do.
 * These pages link every product with ordinary links. Pure — no server imports.
 */
export const LINKS_PER_PAGE = 250;

/** ?page= as a page number: 1 when absent, null when it is not one. */
export function parsePageNumber(raw: string | string[] | undefined): number | null {
  const value = Array.isArray(raw) ? raw[0] : raw;
  if (value === undefined || value === "") return 1;
  return /^[1-9]\d{0,4}$/.test(value) ? Number(value) : null;
}

export const productListPath = (slug: string, page = 1) => `/shops/${slug}/products${page > 1 ? `?page=${page}` : ""}`;

/** Consecutive rows of one category under one heading. */
export function byCategory<T extends { categoryName: string }>(rows: readonly T[]): { name: string; items: T[] }[] {
  const groups: { name: string; items: T[] }[] = [];
  for (const row of rows) {
    const last = groups.at(-1);
    if (last?.name === row.categoryName) last.items.push(row);
    else groups.push({ name: row.categoryName, items: [row] });
  }
  return groups;
}
