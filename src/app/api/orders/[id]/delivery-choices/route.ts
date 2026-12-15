/**
 * docs/delivery-groups-2026-12: what the shop receives or pays for each way of delivering an order
 * (own delivery / GoKesari delivery / pickup), before it chooses. 404 for orders placed before the rule.
 */
import { eq } from "drizzle-orm";
import type { NextRequest } from "next/server";

import { notFound } from "@/lib/errors";
import { ok, route, type RouteContext } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { PERMISSIONS } from "@/server/authz/permissions";
import { requireShopPermission } from "@/server/authz/shop-permission";
import { db } from "@/server/db";
import { orders } from "@/server/db/schema";
import { getShopDeliveryChoices } from "@/server/services/delivery-fee-choices";

export const dynamic = "force-dynamic";

export const GET = route(async (_request: NextRequest, context: RouteContext<{ id: string }>) => {
  await requireUser();
  const { id } = await context.params;
  const order = await db.query.orders.findFirst({ where: eq(orders.id, id), columns: { id: true, shopId: true } });
  if (!order) throw notFound("Order");
  await requireShopPermission(order.shopId, "orders.view", { anyPermission: PERMISSIONS.ORDER_UPDATE_STATUS_ANY });
  const choices = await getShopDeliveryChoices(id);
  if (!choices) throw notFound("Delivery choices");
  return ok(choices);
});
