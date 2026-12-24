/**
 * docs/close-old-orders-2026-12 (flag close_old_orders_enabled): the customer or the shop closes an order placed
 * more than a day ago — COMPLETE (delivered, no money step) or REJECT (normal cancel, paid orders refunded).
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { closeOldOrder } from "@/server/services/old-orders";

export const dynamic = "force-dynamic";

const schema = z.object({
  outcome: z.enum(["COMPLETE", "REJECT"]),
  reason: z.string().max(300).nullish(),
});

export const POST = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  // Signed in first: a guest gets 401 before the body is read (TC-SEC-001).
  const user = await requireUser();
  const { id } = await context.params;
  const body = await parseBody(request, schema);
  return ok(await closeOldOrder(id, user, body));
});
