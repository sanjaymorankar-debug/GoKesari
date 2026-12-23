/**
 * docs/delivery-groups-2026-12 (owner, 23-Dec-2026): the shop gives the customer back the delivery fee of an order it
 * delivered itself. The customer is refunded the way they paid (cash orders: wallet); the shop's next settlement
 * recovers the same amount. Once per order. The owner, staff holding orders.cancel, or operations.
 */
import type { NextRequest } from "next/server";
import { eq } from "drizzle-orm";

import { notFound } from "@/lib/errors";
import { ok, route, type RouteContext } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { requireUser } from "@/server/authz/guards";
import { PERMISSIONS } from "@/server/authz/permissions";
import { requireShopPermission } from "@/server/authz/shop-permission";
import { db } from "@/server/db";
import { orders } from "@/server/db/schema";
import { returnDeliveryFee } from "@/server/services/delivery-fee-return";

export const dynamic = "force-dynamic";

export const POST = route(async (_request: NextRequest, context: RouteContext<{ id: string }>) => {
  const user = await requireUser();
  enforceRateLimit(`return-delivery-fee:${user.id}`, RATE_LIMITS.MUTATION);
  const { id } = await context.params;
  const order = await db.query.orders.findFirst({ where: eq(orders.id, id), columns: { shopId: true } });
  if (!order) throw notFound("Order");
  const access = await requireShopPermission(order.shopId, "orders.cancel", { anyPermission: PERMISSIONS.ORDER_UPDATE_STATUS_ANY });
  return ok(await returnDeliveryFee(id, { id: access.user.id, role: access.user.role }));
});
