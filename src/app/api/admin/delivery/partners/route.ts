/** docs/delivery-partner-hub-2026-11: list delivery partners with their API setup; add a partner (Super Admin; audited). */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route } from "@/server/api/handler";
import { DELIVERY_PROVIDER_KINDS } from "@/server/db/hdms-schema";
import { requireDeliveryConfig } from "@/server/delivery/access";
import { addPartner, listPartnerSetups, listPresets } from "@/server/delivery/partner-setup";
import { AUDIT_ACTIONS, recordAudit } from "@/server/services/audit";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  await requireDeliveryConfig();
  return ok({ partners: await listPartnerSetups(), presets: listPresets() });
});

const schema = z.object({
  code: z.string().trim().min(3).max(24),
  name: z.string().trim().min(2).max(80),
  kind: z.enum(DELIVERY_PROVIDER_KINDS),
  presetKey: z.string().max(60).nullable().optional(),
});

export const POST = route(async (request: NextRequest) => {
  const admin = await requireDeliveryConfig();
  const body = await parseBody(request, schema);
  const view = await addPartner(body, admin.id);
  await recordAudit({
    actorId: admin.id,
    actorRole: admin.role,
    action: AUDIT_ACTIONS.SETTING_CHANGED,
    entityType: "delivery_provider",
    entityId: view.code,
    newValue: { added: true, name: view.name, kind: view.kind, presetKey: body.presetKey ?? null },
  });
  return ok(view);
});
