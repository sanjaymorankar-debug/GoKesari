/**
 * POST { instalments?: number | null } — open the gateway payment for a reserved booking: the whole fee, or (when
 * the admin offers it) the advance of an instalment plan (docs/franchise/INSTALMENTS.md). The areas become ACTIVE
 * only when the gateway's signed webhook confirms the payment (never on the browser's return).
 */
import { z } from "zod";

import { ok, route, type RouteContext } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { requireUser } from "@/server/authz/guards";
import { startBookingPayment } from "@/server/franchise/booking";
import { checkoutUrlOf } from "@/server/franchise/http";
import { validationFailed } from "@/lib/errors";

export const dynamic = "force-dynamic";

const bodySchema = z.object({ instalments: z.number().int().min(1).max(24).nullable().optional() }).strict();

export const POST = route(async (request: Request, { params }: RouteContext<{ id: string }>) => {
  const user = await requireUser();
  enforceRateLimit(`franchise-pay:${user.id}`, RATE_LIMITS.PAYMENT);
  // The body is optional (older pages send none = pay in full).
  const text = await request.text();
  let raw: unknown = {};
  try {
    raw = text.trim() ? JSON.parse(text) : {};
  } catch {
    raw = null;
  }
  const parsed = bodySchema.safeParse(raw);
  if (!parsed.success) throw validationFailed("Choose to pay in full or a number of instalments on offer.");
  const created = await startBookingPayment((await params).id, user, { instalments: parsed.data.instalments ?? null });
  return ok({ intentId: created.intent.id, checkoutUrl: checkoutUrlOf(created as never), checkout: created.checkout ?? null });
});
