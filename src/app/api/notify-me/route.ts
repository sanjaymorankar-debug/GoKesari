/**
 * docs/ux-audit-2026-11: "Notify me" on a shop that is setting up or an out-of-stock item.
 *   POST { shopId } | { shopProductId } → { saved }
 * Signed in. Answers "not available" while rule uxAudit2026.shopVisibility and .showOutOfStock are both off.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { notFound } from "@/lib/errors";
import { ok, parseBody, route } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { requireUser } from "@/server/authz/guards";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { requestNotify } from "@/server/ux-audit/notify-me";

export const dynamic = "force-dynamic";

const schema = z.union([z.object({ shopId: z.string().uuid() }), z.object({ shopProductId: z.string().uuid() })]);

export const POST = route(async (request: NextRequest) => {
  const user = await requireUser();
  const ux = await uxAuditFlags();
  if (!ux.shopVisibility && !ux.showOutOfStock) throw notFound("This feature");
  enforceRateLimit(`notify-me:${user.id}`, RATE_LIMITS.FAVOURITES);
  const body = await parseBody(request, schema);
  return ok(await requestNotify(user.id, body));
});
