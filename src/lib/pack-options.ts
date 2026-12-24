/**
 * Pack sizes on one listing (docs/food-pack-sizes-2026-12): a food shop sells one
 * product in packs — 250 g, 500 g, 1 kg, or 200 ml, 1 L, or 100 pcs — each with its
 * own price (blank until the shop sets it: "Price coming soon"), MRP and In stock /
 * Out of stock switch. Stored on shop_products.pack_options; null = an ordinary listing.
 *
 * Shared by the server (cart, checkout, import) and the client (product card,
 * guest cart, owner editor), so it has no server imports.
 */

/**
 * What a pack's size counts. Absent on a stored pack = grams (packs saved before 23-Dec-2026).
 * "opt" (owner, 24-Dec-2026): a named option such as a fragrance — "Gulab", "Fruti Garden" —
 * for items of one price sold as one product; `grams` is then only the option's place in the list.
 */
export type PackUnit = "g" | "ml" | "pcs" | "opt";

/** One size: how much, in which unit. All packs of a listing share the unit. */
export interface PackSize {
  /** Stable key stored on cart lines and orders: "250g", "1kg", "500ml", "1l", "100pcs". */
  key: string;
  /** What the customer sees: "250 g". */
  label: string;
  /** The size in the pack's unit: grams, or ml / pieces when `unit` says so (sorting). */
  grams: number;
  unit?: PackUnit;
}

export interface PackOption extends PackSize {
  /** This pack's own MRP; absent = not known (no "% off" shown). */
  mrpPaise?: number;
  /** The selling price; null = not priced yet (shown, not orderable). */
  pricePaise: number | null;
  inStock: boolean;
  /**
   * Which of the listing's photos (1 = the first) shows while this pack is picked (owner, 24-Dec-2026:
   * the 500 g jar's photo for 500 g, the 100 g pouch for 100 g). Absent = the listing's main photo.
   */
  photo?: number;
  /** That photo's address, filled in by the server for customers; never stored. */
  imageUrl?: string | null;
}

/** The highest photo number a pack may point at (a listing shows up to 5 photos; room to grow). */
export const MAX_PACK_PHOTO = 10;

/** A stored or submitted photo number, if it is a valid one. */
export function packPhotoOf(value: unknown): number | undefined {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= MAX_PACK_PHOTO ? value : undefined;
}

/**
 * A pack of a bulk-upload cell may end with its photo: "500 g @ 1300 MRP 1300 photo 2".
 * Returns the text without it, and the photo number.
 */
function splitPackPhoto(part: string): { text: string; photo?: number } {
  const m = part.match(/^(.*?)\s*(?:photo|pic|image|img)\s*(?:no\.?\s*)?#?\s*(\d{1,2})\s*$/i);
  const photo = m ? packPhotoOf(Number(m[2])) : undefined;
  return m && photo ? { text: m[1], photo } : { text: part };
}

/** The standard food packs (owner, 02-Dec-2026). */
export const STANDARD_PACKS: readonly { key: string; label: string; grams: number }[] = [
  { key: "250g", label: "250 g", grams: 250 },
  { key: "500g", label: "500 g", grams: 500 },
  { key: "1kg", label: "1 kg", grams: 1000 },
];

export const MAX_PACKS = 12;

/** Longest name of a named option ("Fruti Garden"). */
export const MAX_OPTION_LABEL = 40;

/** A named option's label, tidied: trimmed, single spaces, at most MAX_OPTION_LABEL characters; null when empty. */
export function optionLabel(text: string | null | undefined): string | null {
  const label = (text ?? "").replace(/\s+/g, " ").trim();
  return label && label.length <= MAX_OPTION_LABEL ? label : null;
}

/** The stable cart/order key of a named option: "opt-fruti-garden". */
export function optionKeyFor(label: string): string {
  const slug = label.toLowerCase().normalize("NFKD").replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "");
  return `opt-${slug || "x"}`.slice(0, 60);
}

/** A named option at `position` (1, 2, …). */
export function optionOf(label: string, position: number): PackSize {
  return { key: optionKeyFor(label), label, grams: position, unit: "opt" };
}

const MAX_SIZE = 100_000;

const UNIT_WORDS: [RegExp, PackUnit, number][] = [
  [/^(g|gm|gms|gram|grams|grm|grms)$/, "g", 1],
  [/^(kg|kgs|kilo|kilogram|kilograms)$/, "g", 1000],
  [/^ml$/, "ml", 1],
  [/^(l|lt|ltr|ltrs|lit|litre|litres|liter|liters)$/, "ml", 1000],
  [/^(pc|pcs|piece|pieces)$/, "pcs", 1],
];

/** "250 g", "1 KG", "500ml", "1.5 ltr", "100 pcs" → the size; null when it is not one. */
export function parsePackSize(text: string): PackSize | null {
  const m = text.trim().toLowerCase().replace(/,/g, ".").match(/^(\d+(?:\.\d+)?)\s*([a-z]+)\.?$/);
  const found = m && UNIT_WORDS.find(([p]) => p.test(m[2]));
  if (!m || !found) return null;
  // 0.29 × 1000 is not exactly 290 in floating point.
  const amount = Math.round(Number(m[1]) * found[2] * 1000) / 1000;
  return Number.isInteger(amount) && amount > 0 && amount <= MAX_SIZE ? packSizeOf(amount, found[1]) : null;
}

export function packKeyFor(amount: number, unit: PackUnit = "g"): string {
  if (unit === "opt") return `opt-${amount}`;
  if (unit === "pcs") return `${amount}pcs`;
  const big = amount >= 1000 && amount % 1000 === 0;
  if (unit === "ml") return big ? `${amount / 1000}l` : `${amount}ml`;
  return big ? `${amount / 1000}kg` : `${amount}g`;
}

export function packLabelFor(amount: number, unit: PackUnit = "g"): string {
  if (unit === "opt") return `Option ${amount}`;
  if (unit === "pcs") return `${amount} pcs`;
  const big = amount >= 1000 && amount % 100 === 0;
  if (unit === "ml") return big ? `${amount / 1000} L` : `${amount} ml`;
  return big ? `${amount / 1000} kg` : `${amount} g`;
}

export function packSizeOf(amount: number, unit: PackUnit = "g"): PackSize {
  return { key: packKeyFor(amount, unit), label: packLabelFor(amount, unit), grams: amount, ...(unit === "g" ? {} : { unit }) };
}

/** One pack of a "Pack Size" cell: its size, and its price and MRP when the cell gives them. */
export type PackListItem = PackSize & { pricePaise?: number; mrpPaise?: number; photo?: number };

const toPaise = (text: string): number | null => {
  const paise = Math.round(Number(text) * 100);
  return paise > 0 ? paise : null;
};

/**
 * A "Pack Size" cell listing several packs: "250 g, 500 g, 1 kg" or
 * "200 ml / 1 L". A pack may carry its price and MRP: "1 kg @ 75 MRP 90, 5 kg @ 375".
 * Returns the packs (smallest first) when the cell names two or more sizes of one
 * kind and nothing else; null otherwise (an ordinary pack size).
 */
export function parsePackList(text: string | null | undefined): PackListItem[] | null {
  if (!text) return null;
  const parts = text.split(/[,/|;]| and |\+/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > MAX_PACKS) return null;
  const out: PackListItem[] = [];
  for (const raw of parts) {
    const { text: part, photo } = splitPackPhoto(raw);
    const m = part.match(/^([^@]+?)(?:\s*@\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d{1,2})?)(?:\s*mrp\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d{1,2})?))?)?$/i);
    const size = m && parsePackSize(m[1]);
    if (!m || !size || (out[0] && (out[0].unit ?? "g") !== (size.unit ?? "g"))) return null;
    if (out.some((p) => p.key === size.key)) continue;
    const price = m[2] ? toPaise(m[2]) : undefined;
    const mrp = m[3] ? toPaise(m[3]) : undefined;
    if (price === null || mrp === null) return null;
    out.push({ ...size, ...(price ? { pricePaise: price } : {}), ...(mrp ? { mrpPaise: mrp } : {}), ...(photo ? { photo } : {}) });
  }
  return out.length < 2 ? null : out.sort((a, b) => a.grams - b.grams);
}

/**
 * An "Options" cell (owner, 24-Dec-2026): one product in named choices of one kind, e.g. fragrances
 * "Gulab @ 150 MRP 150, Fruti Garden @ 150, Fantsia @ 150". Each may carry its price and MRP, like a
 * Pack Size cell. Returns the options in the cell's order when it names two or more; null otherwise.
 */
export function parseOptionList(text: string | null | undefined): PackListItem[] | null {
  if (!text) return null;
  const parts = text.split(/[,|;]/).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > MAX_PACKS) return null;
  const out: PackListItem[] = [];
  for (const raw of parts) {
    const { text: part, photo } = splitPackPhoto(raw);
    const m = part.match(/^([^@]+?)(?:\s*@\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d{1,2})?)(?:\s*mrp\s*(?:₹|rs\.?)?\s*(\d+(?:\.\d{1,2})?))?)?$/i);
    const label = m && optionLabel(m[1]);
    if (!m || !label) return null;
    const option = optionOf(label, out.length + 1);
    if (out.some((p) => p.key === option.key)) continue;
    const price = m[2] ? toPaise(m[2]) : undefined;
    const mrp = m[3] ? toPaise(m[3]) : undefined;
    if (price === null || mrp === null) return null;
    out.push({ ...option, ...(price ? { pricePaise: price } : {}), ...(mrp ? { mrpPaise: mrp } : {}), ...(photo ? { photo } : {}) });
  }
  return out.length < 2 ? null : out;
}

/** A bulk-upload row's packs: its Pack Size list, else its Options list; null = an ordinary product. */
export function rowPackList(packSize: string | null | undefined, options: string | null | undefined): PackListItem[] | null {
  return parsePackList(packSize) ?? parseOptionList(options);
}

/** A Pack Size cell without its prices ("1 kg, 5 kg"): what the shared catalogue product keeps and is matched by. */
export const packSizeText = (text: string | undefined): string | undefined => parsePackList(text)?.map((p) => p.label).join(", ") ?? text;

/** The pack of a listed cell whose price is above its MRP, if any (a bulk-upload error). */
export const packAboveMrp = (packs: PackListItem[]) => packs.find((p) => p.pricePaise != null && p.mrpPaise != null && p.pricePaise > p.mrpPaise) ?? null;

/** Reads stored pack_options defensively (jsonb from the database or a request). */
export function normalisePacks(raw: unknown): PackOption[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const out: PackOption[] = [];
  for (const item of raw.slice(0, MAX_PACKS)) {
    if (!item || typeof item !== "object") continue;
    const o = item as Record<string, unknown>;
    const grams = typeof o.grams === "number" && o.grams > 0 ? Math.round(o.grams) : null;
    if (grams == null) continue;
    const unit: PackUnit = o.unit === "ml" || o.unit === "pcs" || o.unit === "opt" ? o.unit : "g";
    // A named option is nothing without its name.
    if (unit === "opt" && !(typeof o.label === "string" && o.label && typeof o.key === "string" && o.key)) continue;
    const key = typeof o.key === "string" && o.key ? o.key : packKeyFor(grams, unit);
    if (out.some((p) => p.key === key)) continue;
    const price = typeof o.pricePaise === "number" && Number.isInteger(o.pricePaise) && o.pricePaise > 0 ? o.pricePaise : null;
    out.push({
      key,
      label: typeof o.label === "string" && o.label ? o.label : packLabelFor(grams, unit),
      grams,
      ...(unit === "g" ? {} : { unit }),
      pricePaise: price,
      ...(typeof o.mrpPaise === "number" && Number.isInteger(o.mrpPaise) && o.mrpPaise > 0 ? { mrpPaise: o.mrpPaise } : {}),
      inStock: o.inStock !== false,
      ...(packPhotoOf(o.photo) ? { photo: packPhotoOf(o.photo) } : {}),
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
