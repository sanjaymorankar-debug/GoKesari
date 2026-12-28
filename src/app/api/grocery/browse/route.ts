/**
 * The next products of /grocery as the customer scrolls (docs/shop-one-page-2026-12).
 * Public: the same filters as the page's address, plus `offset`.
 */
import type { NextRequest } from "next/server";

import { notFound } from "@/lib/errors";
import { parseBrowseFilters, parseOffset } from "@/lib/shop-browse";
import { ok, route } from "@/server/api/handler";
import { getCurrentUser } from "@/server/authz/guards";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { browseGrocery, nearbyScope } from "@/server/services/shop-browse";

export const dynamic = "force-dynamic";

export const GET = route(async (request: NextRequest) => {
  if (!(await isFeatureEnabled("grocery_sections_enabled"))) throw notFound("Page");
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const user = await getCurrentUser();
  const shopIds = await nearbyScope(user?.id, params.all === "1");
  const { items, total } = await browseGrocery(shopIds, parseBrowseFilters(params), { offset: parseOffset(params.offset), userId: user?.id });
  return ok({ items, total });
});
