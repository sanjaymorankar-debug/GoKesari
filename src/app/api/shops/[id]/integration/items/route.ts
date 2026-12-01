/** GET ?status=&q=&page= → the software's items and what each is matched to (mapping screen). */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseQuery, route, type RouteContext } from "@/server/api/handler";
import { itemListSchema, listItemLinks, requireIntegrationAccess } from "@/server/integrations/connections";
import { costVisibleTo } from "@/server/integrations/cost-access";

export const dynamic = "force-dynamic";

export const GET = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const id = z.string().uuid().parse((await context.params).id);
  const actor = await requireIntegrationAccess(id, "view");
  // Owner 01-Dec-2026: staff get the purchase cost only with ?ticket= a ticket the shop owner approved.
  const showCost = await costVisibleTo(id, actor, request.nextUrl.searchParams.get("ticket"), "item list (API)");
  return ok(await listItemLinks(id, parseQuery(request, itemListSchema), { hideCost: !showCost }));
});
