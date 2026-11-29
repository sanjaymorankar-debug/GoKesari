/**
 * docs/ux-audit-2026-11 (A10, B master clean-up): the pure checks behind the admin "Fix data"
 * queue. Each returns a proposed value, or null when the record looks right. Kept free of the
 * database so the rules are unit-tested on their own.
 */

/** Words GoKesari has seen misspelt in shop names and cities (29-Nov-2026 audit), and common shop words. */
const SPELLING: Record<string, string> = {
  neurotherphy: "Neurotherapy",
  neurotheraphy: "Neurotherapy",
  distrirbuter: "Distributor",
  distributer: "Distributor",
  distrubutor: "Distributor",
  pube: "Pune",
  puna: "Pune",
  mumabi: "Mumbai",
  genral: "General",
  stors: "Stores",
  strore: "Store",
  sweeets: "Sweets",
  bakary: "Bakery",
  bakey: "Bakery",
  medicla: "Medical",
  pharmacey: "Pharmacy",
  kirana: "Kirana",
  agarbati: "Agarbatti",
};

const SMALL_WORDS = new Set(["and", "of", "the", "for", "in", "at", "by", "&"]);
const KEEP_UPPER = /^(?:[A-Z]{2,4}|[A-Z]\.?)$/; // "LLP", "GK", "A."

/** "SHREE GANESH  KIRANA" / "shree ganesh kirana" → "Shree Ganesh Kirana". Mixed case is left alone. */
export function titleCaseName(name: string): string | null {
  const trimmed = name.trim().replace(/\s+/g, " ");
  const letters = trimmed.replace(/[^\p{L}]/gu, "");
  if (!/[a-z]/i.test(letters)) return null; // Devanagari etc.: no casing
  const allUpper = letters === letters.toUpperCase();
  const allLower = letters === letters.toLowerCase();
  if (!allUpper && !allLower) return trimmed !== name ? trimmed : null;
  const out = trimmed
    .split(" ")
    .map((w, i) => {
      const lower = w.toLowerCase();
      if (i > 0 && SMALL_WORDS.has(lower)) return lower;
      if (allUpper && KEEP_UPPER.test(w) && w.length <= 3 && !/^[AEIOU]/.test(w) && w !== "THE") return w;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(" ");
  return out !== name ? out : null;
}

/** Known misspellings fixed word by word, keeping the rest of the name as typed. */
export function fixSpelling(text: string): string | null {
  let changed = false;
  const out = text.replace(/\p{L}+/gu, (w) => {
    const fix = SPELLING[w.toLowerCase()];
    if (!fix || fix.toLowerCase() === w.toLowerCase()) return w;
    changed = true;
    return w === w.toUpperCase() ? fix.toUpperCase() : fix;
  });
  return changed ? out : null;
}

const ADDRESS_WORDS = /\b(road|rd|nagar|chowk|peth|lane|galli|society|soc|colony|sector|plot|shop no|near|opp|behind|building|bldg|pune|mumbai|\d{6})\b/i;

/** "Smile Dental Clinic, Shop 4, FC Road, Pune 411004" → "Smile Dental Clinic". */
export function stripAddressFromName(name: string): string | null {
  const m = /^(.{3,}?)\s*(?:,|\s-\s|\s–\s|\|)\s*(.+)$/.exec(name.trim());
  if (!m) return null;
  const [, head, tail] = m;
  if (!ADDRESS_WORDS.test(tail)) return null;
  if (head.trim().length < 3) return null;
  return head.trim();
}

/** The shop type the name points at when it plainly contradicts the chosen one. */
export function shopTypeFromName(name: string, current: string): string | null {
  const n = name.toLowerCase();
  const clinic = /\b(dental|dentist|clinic|hospital|physiotherapy|neurotherapy|diagnostic|dr\.?)\b/.test(n);
  if (clinic && !["DOCTOR_CLINIC", "SUPER_SPECIALITY_CLINIC", "MEDICAL_EQUIPMENT", "PROFESSIONAL_OFFICE", "CONSULTANT"].includes(current)) return "DOCTOR_CLINIC";
  if (/\bcater(er|ers|ing)\b/.test(n) && !["RESTAURANT", "FAST_FOOD", "CAFE", "EVENT_MANAGEMENT", "SWEET_SHOP"].includes(current)) return "RESTAURANT";
  return null;
}

function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j += 1) d[0][j] = j;
  for (let i = 1; i <= a.length; i += 1)
    for (let j = 1; j <= b.length; j += 1) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

/** The city as the PIN code's district names it, when the typed city is that district misspelt or carries the PIN ("Pube 412207"). */
export function cityFromDistrict(city: string, district: string | null): string | null {
  if (!district) return null;
  const typed = city.replace(/[0-9]/g, "").trim();
  if (!typed) return district;
  if (typed.toLowerCase() === district.toLowerCase()) return typed !== city ? typed : null;
  if (editDistance(typed.toLowerCase(), district.toLowerCase()) <= 2 && typed.length >= 3) return district;
  return /[0-9]/.test(city) ? typed : null;
}

/** Items the master list must not carry: a category name entered as a product. */
const PLACEHOLDERS = new Set(["bakery items", "bakery item", "bread", "breads", "pizzas", "pizza", "sandwiches", "sandwich", "pastries", "pastry", "cakes", "snacks", "sweets", "items", "products", "general", "misc", "test", "test product"]);
export function isPlaceholderName(name: string): boolean {
  return PLACEHOLDERS.has(name.trim().toLowerCase().replace(/\s+/g, " "));
}

/** "parle" / "BRITANNIA" → "Parle" / "Britannia"; "ITC" and mixed case are kept. */
export function brandCase(name: string): string | null {
  const t = name.trim();
  if (!/[a-z]/i.test(t)) return null;
  if (t === t.toUpperCase() && t.replace(/[^A-Z]/g, "").length <= 3) return null;
  if (t !== t.toUpperCase() && t !== t.toLowerCase()) return null;
  return titleCaseName(t);
}

/** A packaged item sold as a 1 g pack (cookies, khari…) — the pack size is almost certainly wrong. */
export function impossiblePack(p: { kind: string; netQuantity: number | null; netQuantityUnit: string | null; unit: string; unitSizeMilli: number }): string | null {
  if (p.kind !== "PACKAGED") return null;
  const unit = (p.netQuantityUnit ?? "").toLowerCase();
  if (p.netQuantity != null && p.netQuantity <= 1 && ["g", "gm", "gms", "gram", "grams", "ml"].includes(unit)) return `${p.netQuantity} ${unit} pack`;
  if (p.netQuantity == null && /^(g|gm|ml)$/i.test(p.unit) && p.unitSizeMilli <= 1000) return `${p.unitSizeMilli / 1000} ${p.unit} pack`;
  if (p.netQuantity != null && p.netQuantity <= 0) return `${p.netQuantity} ${unit} pack`;
  return null;
}
