/**
 * Owner 01-Dec-2026: the shop owner allows (POST) or stops (DELETE) GoKesari support seeing the
 * shop's purchase prices for one of its open support tickets; GET lists those tickets.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { noContent, ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireIntegrationAccess } from "@/server/integrations/connections";
import { approveCostAccess, listCostAccess, stopCostAccess } from "@/server/integrations/cost-access";

export const dynamic = "force-dynamic";

const body = z.object({ ticket: z.string().trim().min(1).max(20) });

export const GET = route(async (_request: NextRequest, context: RouteContext<{ id: string }>) => {
  const id = z.string().uuid().parse((await context.params).id);
  await requireIntegrationAccess(id, "view");
  return ok({ tickets: await listCostAccess(id) });
});

export const POST = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const id = z.string().uuid().parse((await context.params).id);
  const actor = await requireIntegrationAccess(id, "manage");
  const { ticket } = await parseBody(request, body);
  return ok(await approveCostAccess(id, actor, ticket));
});

export const DELETE = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const id = z.string().uuid().parse((await context.params).id);
  const actor = await requireIntegrationAccess(id, "manage");
  const { ticket } = await parseBody(request, body);
  await stopCostAccess(id, actor, ticket);
  return noContent();
});
