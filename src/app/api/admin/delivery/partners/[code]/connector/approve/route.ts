/** docs/delivery-partner-hub-2026-11: a second admin makes a partner's pending API setup live (Super Admin; audited). */
import type { NextRequest } from "next/server";

import { ok, route, type RouteContext } from "@/server/api/handler";
import { requireDeliveryConfig } from "@/server/delivery/access";
import { approveConnector } from "@/server/delivery/partner-setup";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";

export const dynamic = "force-dynamic";

export const POST = route(async (_request: NextRequest, context: RouteContext<{ code: string }>) => {
  const admin = await requireDeliveryConfig();
  const { code } = await context.params;
  const view = await approveConnector(code, admin.id);
  await recordAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: AUDIT_ACTIONS.SETTING_CHANGED,
    entityType: "delivery_provider",
    entityId: view.code,
    newValue: { connectorApproved: true, version: view.connectorVersion },
  });
  return ok(view);
});
