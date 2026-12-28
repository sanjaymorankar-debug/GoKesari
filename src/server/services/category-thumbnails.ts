/**
 * Category thumbnails (testers' list 24-Dec-2026, #6): one picture per shop
 * type for the Categories page. A category picture set by staff
 * (product_categories.image_url) wins; otherwise the photo of an active
 * product in that department. A type with neither keeps its emoji tile.
 */
import { sql } from "drizzle-orm";

import { db } from "@/server/db";

type Row = { department: string; url: string | null };

/** Shop type key → picture URL. Throws on a database error (see listShopTypeThumbnails). */
export async function queryShopTypeThumbnails(): Promise<Map<string, string>> {
  const rows = (await db.execute(sql`
      select distinct on (pc.department) pc.department::text as department,
        coalesce(pc.image_url, p.image_url) as url
      from product_categories pc
      left join products p on p.category_id = pc.id and p.is_active and p.image_url is not null
      where pc.is_active and pc.deleted_at is null
        and coalesce(pc.image_url, p.image_url) is not null
      order by pc.department, (pc.image_url is null), pc.sort_order, p.name`)) as unknown as Row[];
  return new Map(rows.filter((r) => r.url).map((r) => [r.department, r.url as string]));
}

export async function listShopTypeThumbnails(): Promise<Map<string, string>> {
  try {
    return await queryShopTypeThumbnails();
  } catch {
    // Pictures are decoration: the page still works with emoji tiles.
    return new Map();
  }
}
