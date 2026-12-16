/**
 * My products / step 3: the boxes the owner edits (StockEditor), kept in step with the server.
 * After a refresh the listings may have new figures (packs saved, "Mark in stock", a sale).
 */
export interface StockDraft {
  price: string;
  stock: string;
  mrp: string;
}

const FIELDS = ["price", "stock", "mrp"] as const;

/**
 * The drafts after the server's figures changed from `before` to `after`: a box the owner has not
 * touched takes the new figure, a typed value is kept. Without this an untouched box would count as
 * an unsaved change, and saving would write the old figure back. A listing sold in packs
 * (`packIds`) is edited in its own pack box, so its boxes always follow the server.
 */
export function rebaseDrafts(
  drafts: ReadonlyMap<string, StockDraft>,
  before: ReadonlyMap<string, StockDraft>,
  after: ReadonlyMap<string, StockDraft>,
  packIds: ReadonlySet<string> = new Set(),
): Map<string, StockDraft> {
  const out = new Map<string, StockDraft>();
  for (const [id, now] of after) {
    const draft = drafts.get(id);
    const was = before.get(id);
    const next = { ...now };
    if (draft && was && !packIds.has(id)) {
      for (const f of FIELDS) if (draft[f].trim() !== was[f].trim()) next[f] = draft[f];
    }
    out.set(id, next);
  }
  return out;
}
