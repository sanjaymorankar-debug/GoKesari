/**
 * docs/delivery-partner-hub-2026-11: save a partner's API setup as pending (PUT) or discard the pending one
 * (DELETE). A second admin makes it live (./approve). Super Admin; audited (the setup holds no secrets).
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { requireDeliveryConfig } from "@/server/delivery/access";
import { discardPendingConnector, saveConnector } from "@/server/delivery/partner-setup";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";

export const dynamic = "force-dynamic";

const schema = z.object({ connector: z.unknown() });

export const PUT = route(async (request: NextRequest, context: RouteContext<{ code: string }>) => {
  const admin = await requireDeliveryConfig();
  const { code } = await context.params;
  const body = await parseBody(request, schema);
  const view = await saveConnector(code, body.connector, admin.id);
  await recordAudit({ actorId: admin.id, actorRole: admin.role, action: AUDIT_ACTIONS.SETTING_CHANGED, entityType: "delivery_provider", entityId: view.code, newValue: { connectorSaved: true, pending: view.pendingConnector } });
  return ok(view);
});

export const DELETE = route(async (_request: NextRequest, context: RouteContext<{ code: string }>) => {
  const admin = await requireDeliveryConfig();
  const { code } = await context.params;
  const view = await discardPendingConnector(code, admin.id);
  await recordAudit({ actorId: admin.id, actorRole: admin.role, action: AUDIT_ACTIONS.SETTING_CHANGED, entityType: "delivery_provider", entityId: view.code, newValue: { pendingConnectorDiscarded: true } });
  return ok(view);
});
