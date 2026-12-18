/**
 * One shop category (operator / admin).
 *   GET    the shops using it
 *   PATCH { name?, description?, groupName?, status?, isFood?, standardGoods? }  rename, describe, regroup,
 *         activate / deactivate, and the type behind it (food licence, standard goods)
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireRole } from "@/server/authz/guards";
import { listShopsInCategory } from "@/server/services/shop-categories";
import { saveShopCategory } from "@/server/services/shop-types";

export const dynamic = "force-dynamic";

export const GET = route(async (_request: NextRequest, context: RouteContext<{ id: string }>) => {
  await requireRole("OPERATOR", "ADMIN");
  const { id } = await context.params;
  return ok({ shops: await listShopsInCategory(id) });
});

const schema = z.object({
  name: z.string().min(2).max(80).optional(),
  description: z.string().max(300).nullish(),
  groupName: z.string().max(60).nullish(),
  status: z.enum(["ACTIVE", "INACTIVE"]).optional(),
  isFood: z.boolean().optional(),
  standardGoods: z.array(z.string().max(80)).max(40).optional(),
});

export const PATCH = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const user = await requireRole("OPERATOR", "ADMIN");
  const { id } = await context.params;
  return ok(await saveShopCategory(id, await parseBody(request, schema), user));
});
