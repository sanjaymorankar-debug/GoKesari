/**
 * Delivery groups (docs/delivery-groups-2026-12). Admin only; every change is audited (who, what, old → new).
 * GET → groups, shop-type mappings, per-shop overrides, unmapped shops, platform-fee settings.
 * PUT { action: "group", id, name?, description?, customerFlatFeePaise?, smallOrderMaxPaise?, freeAbovePaise?, isActive? }
 *     { action: "shopType", shopType, groupId }
 *     { action: "override", shopId, groupId | null }
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route } from "@/server/api/handler";
import { requireRole } from "@/server/authz/guards";
import {
  getDeliveryFeeConfig,
  listGroups,
  listOverrides,
  listShopTypeMappings,
  listUnmappedShops,
  mapShopType,
  setShopOverride,
  updateGroup,
} from "@/server/services/delivery-groups";

export const dynamic = "force-dynamic";

const body = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("group"),
    id: z.string().min(1).max(40),
    name: z.string().min(2).max(60).optional(),
    description: z.string().max(300).optional(),
    customerFlatFeePaise: z.number().int().min(0).max(100_000).optional(),
    smallOrderMaxPaise: z.number().int().min(0).max(10_000_000).nullable().optional(),
    freeAbovePaise: z.number().int().min(0).max(10_000_000).nullable().optional(),
    shopCapBp: z.number().int().min(0).max(10_000).nullable().optional(),
    isActive: z.boolean().optional(),
  }),
  z.object({ action: z.literal("shopType"), shopType: z.string().min(1).max(80), groupId: z.string().min(1).max(40) }),
  z.object({ action: z.literal("override"), shopId: z.string().uuid(), groupId: z.string().min(1).max(40).nullable() }),
]);

export const GET = route(async () => {
  await requireRole("ADMIN");
  const [groups, mappings, overrides, unmapped, config] = await Promise.all([
    listGroups(),
    listShopTypeMappings(),
    listOverrides(),
    listUnmappedShops(),
    getDeliveryFeeConfig(),
  ]);
  return ok({ groups, mappings, overrides, unmapped, config });
});

export const PUT = route(async (request: NextRequest) => {
  const admin = await requireRole("ADMIN");
  const input = await parseBody(request, body);
  const actor = { id: admin.id, role: admin.role };
  if (input.action === "group") {
    return ok(await updateGroup(input.id, { name: input.name, description: input.description, customerFlatFeePaise: input.customerFlatFeePaise, smallOrderMaxPaise: input.smallOrderMaxPaise, freeAbovePaise: input.freeAbovePaise, shopCapBp: input.shopCapBp, isActive: input.isActive }, actor));
  }
  if (input.action === "shopType") {
    await mapShopType(input.shopType, input.groupId, actor);
    return ok({ shopType: input.shopType, groupId: input.groupId });
  }
  await setShopOverride(input.shopId, input.groupId, actor);
  return ok({ shopId: input.shopId, groupId: input.groupId });
});
