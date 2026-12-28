/**
 * docs/ux-audit-2026-11 (B): the owner's "mark hidden items in stock" from Seller Central home.
 *   POST { action: "markInStock", shopProductIds? } → { marked }
 *   POST { action: "undo" }                         → { restored }   (within 24 hours)
 * Owner (or operator / admin) of the shop. 404 while rule uxAudit2026.stockSwitch is off.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { notFound } from "@/lib/errors";
import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { assertCanManageShopCategories } from "@/server/services/product-categories";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { markHiddenItemsInStock, undoMarkInStock } from "@/server/ux-audit/hidden-items";

export const dynamic = "force-dynamic";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("markInStock"), shopProductIds: z.array(z.string().uuid()).max(5000).optional() }),
  z.object({ action: z.literal("undo") }),
]);

export const POST = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const user = await requireUser();
  if (!(await uxAuditFlags()).stockSwitch) throw notFound("This feature");
  const shopId = z.string().uuid().parse((await context.params).id);
  // D-183: the shop check comes before the body is read (403, not 422, for another shop's owner).
  await assertCanManageShopCategories(shopId, user);
  const input = await parseBody(request, body);
  if (input.action === "undo") return ok(await undoMarkInStock(shopId, user));
  return ok(await markHiddenItemsInStock(shopId, user, input.shopProductIds));
});
