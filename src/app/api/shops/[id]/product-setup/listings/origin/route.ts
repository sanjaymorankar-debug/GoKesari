/** My products: the shop sets the country of origin of a product it sells (docs/made-in-india-filter-2026-11). */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { ORIGIN_MAX_LENGTH, setListingOrigin } from "@/server/services/shop-listing-tools";

export const dynamic = "force-dynamic";

const body = z.object({
  shopProductId: z.string().uuid(),
  countryOfOrigin: z.string().trim().max(ORIGIN_MAX_LENGTH, `Country of origin: up to ${ORIGIN_MAX_LENGTH} characters.`).nullable(),
});

export const PATCH = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const user = await requireUser();
  const id = z.string().uuid().parse((await context.params).id);
  const { shopProductId, countryOfOrigin } = await parseBody(request, body);
  return ok(await setListingOrigin(id, shopProductId, countryOfOrigin, user as never));
});
