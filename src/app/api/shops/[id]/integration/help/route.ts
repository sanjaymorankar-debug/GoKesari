/**
 * POST { software, details? } → a help-desk ticket asking GoKesari support to connect the shop's
 * software (owner 30-Nov-2026, Q7: the owner connects it alone, or asks support to help).
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { enforceRateLimit } from "@/server/api/rate-limit";
import { createTicket } from "@/server/aftercare/support-tickets";
import { requireIntegrationAccess } from "@/server/integrations/connections";

export const dynamic = "force-dynamic";

const bodySchema = z.object({
  software: z.string().trim().min(2).max(80),
  details: z.string().trim().max(2000).optional(),
});

export const POST = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const id = z.string().uuid().parse((await context.params).id);
  const actor = await requireIntegrationAccess(id, "manage");
  enforceRateLimit(`integration-help:${actor.id}`, { limit: 3, windowMs: 60 * 60_000 });
  const body = await parseBody(request, bodySchema);
  const ticket = await createTicket(
    {
      category: "OTHER",
      shopId: id,
      subject: `Help me connect my software: ${body.software}`,
      description:
        `Please help connect this shop's billing / inventory software to GoKesari, so its products, MRP, selling price, purchase price, stock and photos come in automatically.\n\n` +
        `Software: ${body.software}\n` +
        (body.details ? `Owner's note: ${body.details}\n` : "") +
        `\nSettings → Accounting software (/shop/settings/integrations?shop=${id}).`,
    },
    { id: actor.id, role: actor.role },
  );
  return ok({ ticketId: ticket.id, ticketNumber: ticket.ticketNumber });
});
