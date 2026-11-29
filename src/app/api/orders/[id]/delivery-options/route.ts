/**
 * docs/delivery-partner-hub-2026-11: the shop's delivery options list for a ready order (own riders, GoKesari
 * riders, every delivery partner — price, time, Best) and the shop's choice.
 *   GET  ?refresh=1  → the list (prices asked again when stale or on refresh)
 *   POST { key }     → books that option (a failed partner booking falls back to the next partner)
 * The order's shop (orders.view / orders.edit) or support. Flags hdms_enabled + delivery_options_compare_enabled.
 */
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";
import { z } from "zod";

import { notFound } from "@/lib/errors";
import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { requireUser } from "@/server/authz/guards";
import { PERMISSIONS } from "@/server/authz/permissions";
import { requireShopPermission } from "@/server/authz/shop-permission";
import { db } from "@/server/db";
import { orders } from "@/server/db/schema";
import { chooseDeliveryOption, getDeliveryOptions } from "@/server/delivery/options";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";

export const dynamic = "force-dynamic";

async function access(id: string, permission: "orders.view" | "orders.edit") {
  const order = await db.query.orders.findFirst({ where: eq(orders.id, id), columns: { id: true, shopId: true } });
  if (!order) throw notFound("Order");
  return requireShopPermission(order.shopId, permission, { anyPermission: PERMISSIONS.ORDER_UPDATE_STATUS_ANY });
}

export const GET = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  await requireUser();
  const { id } = await context.params;
  const { user } = await access(id, "orders.view");
  const refresh = new URL(request.url).searchParams.get("refresh") === "1";
  if (refresh) enforceRateLimit(`delivery-options:${user.id}`, RATE_LIMITS.MUTATION);
  return ok(await getDeliveryOptions(id, { refresh }));
});

const schema = z.object({ key: z.string().trim().min(1).max(200) });

export const POST = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  await requireUser();
  const { id } = await context.params;
  const { user } = await access(id, "orders.edit");
  enforceRateLimit(`delivery-options:${user.id}`, RATE_LIMITS.MUTATION);
  const { key } = await parseBody(request, schema);
  const view = await chooseDeliveryOption(id, key, { id: user.id, role: user.role });
  await recordAudit({
    actorId: user.id,
    actorRole: user.role,
    action: AUDIT_ACTIONS.ORDER_STATUS_CHANGED,
    entityType: "order",
    entityId: id,
    newValue: { deliveryOptionChosen: key, outcome: view.outcome, detail: view.detail },
  }).catch(() => undefined);
  return ok(view);
});
