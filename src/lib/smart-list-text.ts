/**
 * A shopping list as text (typed by the customer, or read from a photo by the
 * phone itself when the AI reader is not set up): one item per line. Pure,
 * so the page and the server split it the same way.
 */
import { listItemName } from "@/lib/qty-words";

export const MAX_LIST_LINES = 100;
export const MAX_LIST_TEXT = 20_000;

/** Words that mark a heading, date or bill total rather than an item. */
const NOT_ITEMS = /^(?:total|sub ?total|grand total|amount|date|list|shopping list|items?|qty|rate|price|rs\.?|₹|bill|invoice|thank you)\b/iu;

export interface ListTextLine {
  /** The line as written (trimmed). */
  raw: string;
  /** The item's name without quantity or numbering. */
  name: string;
}

/** Splits a list into item lines: one per line (commas also split a long line), headings and totals left out. */
export function splitListText(text: string): ListTextLine[] {
  const out: ListTextLine[] = [];
  for (const chunk of text.slice(0, MAX_LIST_TEXT).split(/\r?\n|;/)) {
    // "Sugar 1kg, Tea, Milk 2L" on one line is three items.
    const parts = chunk.includes(",") && !/\d,\d/.test(chunk) ? chunk.split(",") : [chunk];
    for (const part of parts) {
      const raw = part.replace(/\s+/g, " ").trim();
      if (!raw || NOT_ITEMS.test(raw)) continue;
      const name = listItemName(raw);
      // Needs at least two letters in any script (OCR noise like "|" or "~" is dropped).
      if ((name.match(/\p{L}/gu) ?? []).length < 2) continue;
      out.push({ raw, name });
      if (out.length >= MAX_LIST_LINES) return out;
    }
  }
  return out;
}
