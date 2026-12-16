/**
 * The next products of a shop's page as the customer scrolls (docs/shop-one-page-2026-12).
 * Public: the same filters as the page's address, plus `offset`. 404 for a shop that is not live.
 */
import type { NextRequest } from "next/server";

import { notFound } from "@/lib/errors";
import { isGroceryShopType } from "@/lib/grocery/sections";
import { parseBrowseFilters } from "@/lib/shop-browse";
import { ok, route, type RouteContext } from "@/server/api/handler";
import { getCurrentUser } from "@/server/authz/guards";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { browseShop } from "@/server/services/shop-browse";
import { getPublicShopById } from "@/server/services/shops";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const GET = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const { id } = await context.params;
  const shop = UUID.test(id) ? await getPublicShopById(id) : null;
  if (!shop) throw notFound("Shop");
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const offset = Math.min(100_000, Math.max(0, Math.floor(Number(params.offset) || 0)));
  const [user, sections] = await Promise.all([getCurrentUser(), isFeatureEnabled("grocery_sections_enabled")]);
  const { items, total } = await browseShop(id, parseBrowseFilters(params), {
    offset,
    userId: user?.id,
    grocery: sections && isGroceryShopType(shop.shopType),
  });
  return ok({ items, total });
});
