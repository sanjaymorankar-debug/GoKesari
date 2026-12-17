/**
 * The next products of /puja as the customer scrolls (docs/shop-one-page-2026-12).
 * Public: the same filters as the page's address, plus `offset`.
 */
import type { NextRequest } from "next/server";

import { parseBrowseFilters, parseOffset } from "@/lib/shop-browse";
import { ok, route } from "@/server/api/handler";
import { getCurrentUser } from "@/server/authz/guards";
import { liveFestivalCollections } from "@/server/puja/admin";
import { browsePuja, nearbyScope } from "@/server/services/shop-browse";

export const dynamic = "force-dynamic";

export const GET = route(async (request: NextRequest) => {
  const params = Object.fromEntries(new URL(request.url).searchParams);
  const [user, live] = await Promise.all([getCurrentUser(), liveFestivalCollections()]);
  const shopIds = await nearbyScope(user?.id, params.all === "1");
  const { items, total } = await browsePuja(shopIds, parseBrowseFilters(params), {
    offset: parseOffset(params.offset),
    userId: user?.id,
    liveFestivals: live.map((l) => l.festivalKey),
  });
  return ok({ items, total });
});
