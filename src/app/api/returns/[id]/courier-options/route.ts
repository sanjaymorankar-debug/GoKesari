/**
 * Courier partners that can collect this return, with their price (docs/shadowfax-2026-12).
 * Shop owner of the return's shop or staff only; booking is PATCH /api/returns/[id] { action: "book_courier" }.
 */
import type { NextRequest } from "next/server";

import { ok, route, type RouteContext } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { returnCourierOptions } from "@/server/delivery/return-courier";

export const dynamic = "force-dynamic";

export const GET = route(async (_request: NextRequest, context: RouteContext<{ id: string }>) => {
  const user = await requireUser();
  const { id } = await context.params;
  return ok({ options: await returnCourierOptions(id, user) });
});
