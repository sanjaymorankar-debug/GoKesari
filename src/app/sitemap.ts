/** /sitemap.xml (docs/seo-2026-12). Built per request, not at build time: shops and products change all day. */
import type { MetadataRoute } from "next";

import { buildSitemap } from "@/server/services/sitemap";

export const dynamic = "force-dynamic";

/** Anyone may ask for this file and it reads the whole storefront, so one answer serves ten minutes. */
const KEEP_MS = 10 * 60 * 1000;
let kept: { at: number; entries: Promise<MetadataRoute.Sitemap> } | null = null;

export default function sitemap(): Promise<MetadataRoute.Sitemap> {
  if (kept && Date.now() - kept.at < KEEP_MS) return kept.entries;
  const mine = { at: Date.now(), entries: buildSitemap() };
  kept = mine;
  // A failed read is not kept: the next request tries again.
  mine.entries.catch(() => {
    if (kept === mine) kept = null;
  });
  return mine.entries;
}
