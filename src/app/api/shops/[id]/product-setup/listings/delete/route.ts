/** My products: the owner deletes one or many listings (hidden, restorable). POST { shopProductIds } → { deleted } */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { assertCanManageShopCategories } from "@/server/services/product-categories";
import { deleteListings, MAX_DELETE_RESTORE } from "@/server/services/shop-product-setup";

export const dynamic = "force-dynamic";

const body = z.object({ shopProductIds: z.array(z.string().uuid()).min(1).max(MAX_DELETE_RESTORE) });

export const POST = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const user = await requireUser();
  const id = z.string().uuid().parse((await context.params).id);
  // D-183: the shop check comes before the body is read (403, not 422, for another shop's owner).
  await assertCanManageShopCategories(id, user);
  const { shopProductIds } = await parseBody(request, body);
  return ok(await deleteListings(id, shopProductIds, user));
});
