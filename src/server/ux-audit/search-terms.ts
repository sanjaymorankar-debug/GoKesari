/**
 * docs/ux-audit-2026-11 (A5): what a customer types, widened to what shops list.
 *
 * - Common Indian spellings and Hindi / Marathi words for everyday goods map to the
 *   English word the catalogue uses ("tur", "arhar", "तूर डाळ" → "toor dal").
 * - A word that names a kind of shop ("milk", "medicine", "book") also finds the shops
 *   of that type, so a search never comes back empty while such a shop is nearby.
 *
 * Kept as data on purpose: operations can extend it without touching the search code.
 */
import type { ShopTypeKey } from "@/lib/shop-types";

/** Each group: the catalogue's word first, then the other ways people write it. */
const SYNONYM_GROUPS: readonly (readonly string[])[] = [
  ["toor", "tur", "tuar", "arhar", "तूर", "तुअर", "अरहर", "तुवर"],
  ["dal", "daal", "dhal", "डाळ", "दाल"],
  ["milk", "doodh", "dudh", "दूध", "दुध"],
  ["curd", "dahi", "दही"],
  ["ghee", "tup", "तूप", "घी"],
  ["paneer", "पनीर"],
  ["butter", "makhan", "लोणी", "मक्खन"],
  ["rice", "chawal", "tandul", "तांदूळ", "चावल"],
  ["wheat", "gehu", "gahu", "गहू", "गेहूं", "गेहूँ"],
  ["atta", "aata", "pith", "पीठ", "आटा"],
  ["sugar", "chini", "sakhar", "साखर", "चीनी"],
  ["salt", "namak", "meeth", "मीठ", "नमक"],
  ["oil", "tel", "तेल"],
  ["tea", "chai", "chaha", "चहा", "चाय"],
  ["bread", "pav", "pao", "पाव", "ब्रेड"],
  ["sweets", "sweet", "mithai", "मिठाई", "मिठाया"],
  ["onion", "kanda", "pyaz", "कांदा", "प्याज"],
  ["potato", "batata", "aloo", "बटाटा", "आलू"],
  ["tomato", "tamatar", "टोमॅटो", "टमाटर"],
  ["paracetamol", "crocin", "dolo", "calpol", "पॅरासिटामॉल"],
  ["medicine", "medicines", "dawai", "aushadh", "औषध", "दवा", "दवाई"],
  ["book", "books", "pustak", "पुस्तक", "किताब"],
  ["agarbatti", "incense", "अगरबत्ती"],
  ["vegetables", "vegetable", "sabzi", "bhaji", "भाजी", "सब्ज़ी", "सब्जी"],
  ["fruits", "fruit", "phal", "फळ", "फल"],
];

/** Words that name the kind of shop that sells them. */
const SHOP_TYPE_HINTS: readonly [string, readonly ShopTypeKey[]][] = [
  ["milk", ["DAIRY"]],
  ["curd", ["DAIRY"]],
  ["paneer", ["DAIRY"]],
  ["ghee", ["DAIRY", "GROCERY_KIRANA"]],
  ["butter", ["DAIRY"]],
  ["dairy", ["DAIRY"]],
  ["bread", ["BAKERY"]],
  ["cake", ["BAKERY"]],
  ["bakery", ["BAKERY"]],
  ["sweets", ["SWEET_SHOP"]],
  ["dal", ["GROCERY_KIRANA", "SUPERMARKET", "CONVENIENCE_STORE"]],
  ["toor", ["GROCERY_KIRANA", "SUPERMARKET", "CONVENIENCE_STORE"]],
  ["rice", ["GROCERY_KIRANA", "SUPERMARKET", "CONVENIENCE_STORE"]],
  ["sugar", ["GROCERY_KIRANA", "SUPERMARKET", "CONVENIENCE_STORE"]],
  ["atta", ["GROCERY_KIRANA", "SUPERMARKET", "CONVENIENCE_STORE"]],
  ["oil", ["GROCERY_KIRANA", "SUPERMARKET", "CONVENIENCE_STORE"]],
  ["grocery", ["GROCERY_KIRANA", "SUPERMARKET", "CONVENIENCE_STORE"]],
  ["kirana", ["GROCERY_KIRANA"]],
  ["vegetables", ["FRUIT_VEGETABLE"]],
  ["fruits", ["FRUIT_VEGETABLE"]],
  ["onion", ["FRUIT_VEGETABLE"]],
  ["potato", ["FRUIT_VEGETABLE"]],
  ["medicine", ["PHARMACY"]],
  ["paracetamol", ["PHARMACY"]],
  ["pharmacy", ["PHARMACY"]],
  ["chemist", ["PHARMACY"]],
  ["book", ["BOOKSTORE", "STATIONERY_STORE"]],
  ["stationery", ["STATIONERY_STORE"]],
  ["agarbatti", ["GROCERY_KIRANA", "GENERAL_TRADING"]],
  ["meat", ["MEAT_SHOP"]],
  ["chicken", ["MEAT_SHOP", "POULTRY_SUPPLY"]],
  ["flowers", ["FLOWER_SHOP"]],
  ["doctor", ["DOCTOR_CLINIC", "SUPER_SPECIALITY_CLINIC"]],
];

const norm = (w: string) => w.normalize("NFC").toLowerCase().trim();

const CANONICAL = new Map<string, string>();
for (const group of SYNONYM_GROUPS) for (const w of group) CANONICAL.set(norm(w), group[0]);

function words(query: string): string[] {
  return norm(query)
    .split(/[\s,.;/+\-]+/u)
    .filter(Boolean)
    .slice(0, 6);
}

/**
 * The query as typed first, then (when any word has a known form) the query with
 * every word in its catalogue form. At most two variants, so search stays two reads.
 */
export function expandQuery(query: string): string[] {
  const q = query.trim();
  if (!q) return [];
  const canonical = words(q)
    .map((w) => CANONICAL.get(w) ?? w)
    .join(" ");
  return canonical && canonical !== norm(q) ? [q, canonical] : [q];
}

/** Shop types the query points at ("milk" → DAIRY). */
export function shopTypesForQuery(query: string, labels: readonly { key: string; label: string }[] = []): ShopTypeKey[] {
  const out = new Set<ShopTypeKey>();
  const ws = words(query).map((w) => CANONICAL.get(w) ?? w);
  for (const w of ws) for (const [hint, types] of SHOP_TYPE_HINTS) if (w === hint) types.forEach((t) => out.add(t));
  const q = norm(query);
  if (q.length >= 4) for (const { key, label } of labels) if (norm(label).includes(q)) out.add(key as ShopTypeKey);
  return [...out];
}
