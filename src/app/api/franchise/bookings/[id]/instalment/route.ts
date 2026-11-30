/**
 * POST — the franchise owner pays the next instalment of a booking paid in instalments
 * (docs/franchise/INSTALMENTS.md). The amount comes from the schedule; the webhook applies the payment.
 */
import { ok, route, type RouteContext } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { requireUser } from "@/server/authz/guards";
import { startInstalmentPayment } from "@/server/franchise/instalments";
import { checkoutUrlOf } from "@/server/franchise/http";

export const dynamic = "force-dynamic";

export const POST = route(async (_request: Request, { params }: RouteContext<{ id: string }>) => {
  const user = await requireUser();
  enforceRateLimit(`franchise-pay:${user.id}`, RATE_LIMITS.PAYMENT);
  const created = await startInstalmentPayment((await params).id, user);
  return ok({ intentId: created.intent.id, checkoutUrl: checkoutUrlOf(created as never), checkout: created.checkout ?? null });
});
