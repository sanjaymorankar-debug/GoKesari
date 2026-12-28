/**
 * docs/food-pack-sizes-2026-12: a food listing's pack sizes (250 g / 500 g / 1 kg) — each pack's
 * price (null = "Price coming soon") and In stock switch. PUT replaces the packs; `packs: null`
 * sells the product as an ordinary listing again.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { MAX_OPTION_LABEL, MAX_PACK_PHOTO, MAX_PACKS } from "@/lib/pack-options";
import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { setListingPacks } from "@/server/services/listing-packs";

export const dynamic = "force-dynamic";

const body = z.object({
  shopProductId: z.string().uuid(),
  packs: z
    .array(
      z.object({
        grams: z.number().int().positive(),
        unit: z.enum(["g", "ml", "pcs", "opt"]).optional(),
        label: z.string().max(MAX_OPTION_LABEL).nullish(),
        pricePaise: z.number().int().positive().nullable(),
        mrpPaise: z.number().int().positive().nullish(),
        inStock: z.boolean(),
        photo: z.number().int().min(1).max(MAX_PACK_PHOTO).nullish(),
      }),
    )
    .max(MAX_PACKS)
    .nullable(),
});

export const PUT = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const user = await requireUser();
  const id = z.string().uuid().parse((await context.params).id);
  const { shopProductId, packs } = await parseBody(request, body);
  return ok({ packs: await setListingPacks(id, shopProductId, packs, user) });
});
