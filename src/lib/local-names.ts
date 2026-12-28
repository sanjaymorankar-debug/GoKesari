/**
 * A product's Marathi and Hindi names as the customer reads them beside the shop's own name:
 * "(तूर डाळ / अरहर दाल)" (owner, 22 and 24 Dec 2026). One name when both languages say the same.
 */
export function localNamesLabel(p: { nameMr?: string | null; nameHi?: string | null }): string | null {
  const names = [...new Set([p.nameMr, p.nameHi].map((n) => n?.replace(/\s+/g, " ").trim()).filter((n): n is string => Boolean(n)))];
  return names.length ? `(${names.join(" / ")})` : null;
}

const DEVANAGARI = /[ऀ-ॿ]/;
/** The longest local name kept; the same limit as the puja catalogue's names. */
export const MAX_LOCAL_NAME = 100;

/** A Hindi or Marathi name from a file: trimmed, or null when it has no Devanagari letter or is too long. */
export function cleanLocalName(value: string | null | undefined): string | null {
  const t = value?.replace(/\s+/g, " ").trim();
  return t && t.length <= MAX_LOCAL_NAME && DEVANAGARI.test(t) ? t : null;
}
