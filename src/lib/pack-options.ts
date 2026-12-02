/**
 * Pack sizes on one listing (docs/food-pack-sizes-2026-12): a food shop sells one
 * product in packs — 250 g, 500 g, 1 kg — each with its own price (blank until
 * the shop sets it: "Price coming soon") and its own In stock / Out of stock
 * switch. Stored on shop_products.pack_options; null = an ordinary listing.
 *
 * Shared by the server (cart, checkout, import) and the client (product card,
 * guest cart, owner editor), so it has no server imports.
 */

export interface PackOption {
  /** Stable key stored on cart lines and orders: "250g", "500g", "1kg". */
  key: string;
  /** What the customer sees: "250 g". */
  label: string;
  /** Net weight in grams (sorting, unit price). */
  grams: number;
  /** The selling price; null = not priced yet (shown, not orderable). */
  pricePaise: number | null;
  inStock: boolean;
}

/** The standard food packs (owner, 02-Dec-2026). */
export const STANDARD_PACKS: readonly { key: string; label: string; grams: number }[] = [
  { key: "250g", label: "250 g", grams: 250 },
  { key: "500g", label: "500 g", grams: 500 },
  { key: "1kg", label: "1 kg", grams: 1000 },
];

export const MAX_PACKS = 6;

/** "250 g", "250g", "250 gm", "250 grm", "0.5 kg", "1 KG", "1kg" → grams; null when not a weight. */
export function parsePackWeight(text: string): number | null {
  const m = text.trim().toLowerCase().replace(/,/g, ".").match(/^(\d+(?:\.\d+)?)\s*(g|gm|gms|gram|grams|grm|grms|kg|kgs|kilo|kilogram|kilograms)\.?$/);
  if (!m) return null;
  const n = Number(m[1]);
  if (!Number.isFinite(n) || n <= 0) return null;
  const grams = m[2].startsWith("k") ? n * 1000 : n;
  return Number.isInteger(grams) && grams <= 100_000 ? grams : null;
}

export function packKeyFor(grams: number): string {
  return grams >= 1000 && grams % 1000 === 0 ? `${grams / 1000}kg` : `${grams}g`;
}

export function packLabelFor(grams: number): string {
  return grams >= 1000 && grams % 100 === 0 ? `${grams / 1000} kg` : `${grams} g`;
}

/**
 * A "Pack Size" cell listing several packs: "250 g, 500 g, 1 kg" or
 * "250g / 500g / 1kg". Returns the packs (lightest first) when the cell names
 * two or more weights and nothing else; null otherwise (an ordinary pack size).
 */
export function parsePackList(text: string | null | undefined): { key: string; label: string; grams: number }[] | null {
  if (!text) return null;
  const parts = text.split(/[,/|;]| and |\+/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > MAX_PACKS) return null;
  const grams: number[] = [];
  for (const p of parts) {
    const g = parsePackWeight(p);
    if (g == null) return null;
    if (!grams.includes(g)) grams.push(g);
  }
  if (grams.length < 2) return null;
  return grams.sort((a, b) => a - b).map((g) => ({ key: packKeyFor(g), label: packLabelFor(g), grams: g }));
}

/** Reads stored pack_options defensively (jsonb from the database or a request). */
export function normalisePacks(raw: unknown): PackOption[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: PackOption[] = [];
  for (const item of raw.slice(0, MAX_PACKS)) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const grams = typeof o.grams === "number" && o.grams > 0 ? Math.round(o.grams) : null;
    if (grams == null) continue;
    const key = typeof o.key === "string" && o.key ? o.key : packKeyFor(grams);
    if (out.some((p) => p.key === key)) continue;
    const price = typeof o.pricePaise === "number" && Number.isInteger(o.pricePaise) && o.pricePaise > 0 ? o.pricePaise : null;
    out.push({
      key,
      label: typeof o.label === "string" && o.label ? o.label : packLabelFor(grams),
      grams,
      pricePaise: price,
      inStock: o.inStock !== false,
    });
  }
  return out.length ? out.sort((a, b) => a.grams - b.grams) : null;
}

export function packBuyable(p: PackOption): boolean {
  return p.pricePaise != null && p.inStock;
}

/**
 * The pack a cart line means. A named key must exist; an empty key (an older
 * app or a line added without a choice) means the first buyable pack, else the
 * first pack — the same answer everywhere, so the cart and checkout agree.
 */
export function resolvePack(packs: PackOption[], packKey: string | null | undefined): PackOption | null {
  if (packKey) return packs.find((p) => p.key === packKey) ?? null;
  return packs.find(packBuyable) ?? packs[0] ?? null;
}

/**
 * The listing's summary columns while it sells in packs, kept in step by
 * every writer: the lowest set price stands for the listing (sorting, "from
 * ₹…"), it is on sale while any pack is priced, and available while any
 * pack is in stock. Stock is not counted (In stock / Out of stock only).
 */
export function packSummary(packs: PackOption[]): {
  pricePaise: number | null;
  saleEnabled: boolean;
  isAvailable: boolean;
} {
  const prices = packs.map((p) => p.pricePaise).filter((p): p is number => p != null);
  return {
    pricePaise: prices.length ? Math.min(...prices) : null,
    saleEnabled: prices.length > 0,
    isAvailable: packs.some((p) => p.inStock),
  };
}

/** Key of one cart line on a product card / in the guest cart: product, plus pack when there is one. */
export function cartLineKey(shopProductId: string, packKey?: string | null): string {
  return packKey ? `${shopProductId}|${packKey}` : shopProductId;
}

/** The name a cart line, order item, invoice and packing slip show: "Besan Ladoo (500 g)". */
export function nameWithPack(name: string, pack: Pick<PackOption, "label"> | null | undefined): string {
  return pack ? `${name} (${pack.label})` : name;
}
