/** My products: use the online price as the in-shop price for the chosen listings (owner 30-Nov-2026). */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { matchInShopPrices } from "@/server/services/shop-listing-tools";

export const dynamic = "force-dynamic";

const body = z.object({ shopProductIds: z.array(z.string().uuid()).min(1).max(1000) });

export const POST = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const user = await requireUser();
  const id = z.string().uuid().parse((await context.params).id);
  const { shopProductIds } = await parseBody(request, body);
  return ok(await matchInShopPrices(id, shopProductIds, user as never));
});
