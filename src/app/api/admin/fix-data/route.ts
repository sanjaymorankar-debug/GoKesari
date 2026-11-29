/**
 * docs/ux-audit-2026-11: Admin → Fix data.
 *   POST { action: "scan" }                     → { proposed }
 *   POST { action: "apply", id, value? }        → { status }
 *   POST { action: "reject", id }               → { ok }
 *   POST { action: "undo", id }                 → { ok }
 * Operators and admins (shop fixes: SHOP_UPDATE_ANY; product / brand fixes: PRODUCT_APPROVE).
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { forbidden } from "@/lib/errors";
import { ok, parseBody, route } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { applyFix, rejectFix, revertFix, scanForFixes } from "@/server/ux-audit/data-fix";

export const dynamic = "force-dynamic";

const body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("scan") }),
  z.object({ action: z.literal("apply"), id: z.string().uuid(), value: z.unknown().optional() }),
  z.object({ action: z.literal("reject"), id: z.string().uuid() }),
  z.object({ action: z.literal("undo"), id: z.string().uuid() }),
]);

export const POST = route(async (request: NextRequest) => {
  const user = await requireUser();
  if (!can(user.role, PERMISSIONS.SHOP_UPDATE_ANY) && !can(user.role, PERMISSIONS.PRODUCT_APPROVE)) throw forbidden();
  const input = await parseBody(request, body);
  if (input.action === "scan") return ok(await scanForFixes());
  if (input.action === "apply") return ok({ status: (await applyFix(input.id, user, input.value)).status });
  if (input.action === "reject") return ok({ ok: (await rejectFix(input.id, user), true) });
  return ok({ ok: (await revertFix(input.id, user), true) });
});
