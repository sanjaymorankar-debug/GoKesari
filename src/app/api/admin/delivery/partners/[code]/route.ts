/** docs/delivery-partner-hub-2026-11: one partner's setup, name / kind / coverage, and removal (Super Admin; audited). */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { DELIVERY_PROVIDER_KINDS } from "@/server/db/hdms-schema";
import { requireDeliveryConfig } from "@/server/delivery/access";
import { getPartnerSetup, removePartner, updatePartnerDetails } from "@/server/delivery/partner-setup";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";

export const dynamic = "force-dynamic";

export const GET = route(async (_request: NextRequest, context: RouteContext<{ code: string }>) => {
  await requireDeliveryConfig();
  const { code } = await context.params;
  return ok(await getPartnerSetup(code));
});

const prefixes = z.array(z.string().trim().regex(/^\d{1,6}$/)).max(500);
const schema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  kind: z.enum(DELIVERY_PROVIDER_KINDS).optional(),
  coverage: z
    .object({
      pincodePrefixes: prefixes.optional(),
      excludedPincodePrefixes: prefixes.optional(),
      codAllowed: z.boolean().optional(),
      maxOrderValuePaise: z.number().int().min(0).max(100_000_000).nullable().optional(),
      maxCodValuePaise: z.number().int().min(0).max(100_000_000).nullable().optional(),
      openFrom: z.string().max(5).nullable().optional(),
      openTo: z.string().max(5).nullable().optional(),
      days: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    })
    .optional(),
});

export const PATCH = route(async (request: NextRequest, context: RouteContext<{ code: string }>) => {
  const admin = await requireDeliveryConfig();
  const { code } = await context.params;
  const body = await parseBody(request, schema);
  const view = await updatePartnerDetails(code, body, admin.id);
  await recordAudit({ actorId: admin.id, actorRole: admin.role, action: AUDIT_ACTIONS.SETTING_CHANGED, entityType: "delivery_provider", entityId: view.code, newValue: body });
  return ok(view);
});

export const DELETE = route(async (_request: NextRequest, context: RouteContext<{ code: string }>) => {
  const admin = await requireDeliveryConfig();
  const { code } = await context.params;
  await removePartner(code);
  await recordAudit({ actorId: admin.id, actorRole: admin.role, action: AUDIT_ACTIONS.SETTING_CHANGED, entityType: "delivery_provider", entityId: code.toUpperCase(), newValue: { removed: true } });
  return ok({ removed: true });
});
