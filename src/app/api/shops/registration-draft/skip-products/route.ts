/**
 * Shop registration (owner, 02-Dec-2026): POST — "Skip for now" on the add-products screen after go-live.
 * The shop is already live; the wizard finishes (DONE) and the owner adds products later from My shop → Products.
 */
import { ok, route } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { wizardActor } from "@/server/api/wizard-actor";
import { skipProductsForNow } from "@/server/services/shop-registration-wizard";

export const dynamic = "force-dynamic";

export const POST = route(async (request: Request) => {
  const user = await wizardActor(request);
  enforceRateLimit(`registration-draft:${user.id}`, RATE_LIMITS.MUTATION);
  return ok(await skipProductsForNow(user));
});
