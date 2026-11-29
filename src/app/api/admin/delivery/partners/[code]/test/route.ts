/**
 * docs/delivery-partner-hub-2026-11: test console for a partner's API setup (Super Admin). Sign in, price
 * and track make real read-only calls with the stored credentials; booking and cancelling only show the
 * request that would be sent. Credentials are masked in everything returned.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route, type RouteContext } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { requireDeliveryConfig } from "@/server/delivery/access";
import { testPartner } from "@/server/delivery/partner-setup";

export const dynamic = "force-dynamic";

const schema = z.object({
  operation: z.enum(["signin", "quote", "track", "book_preview", "cancel_preview"]),
  ref: z.string().trim().max(120).nullable().optional(),
  sample: z.object({
    pickupPincode: z.string().regex(/^\d{6}$/),
    dropPincode: z.string().regex(/^\d{6}$/),
    weightKg: z.number().min(0.05).max(500),
    cod: z.boolean(),
    valueRupees: z.number().min(1).max(1_000_000),
    distanceKm: z.number().min(0.1).max(3000).optional(),
  }),
});

export const POST = route(async (request: NextRequest, context: RouteContext<{ code: string }>) => {
  const admin = await requireDeliveryConfig();
  enforceRateLimit(`delivery-partner-test:${admin.id}`, RATE_LIMITS.MUTATION);
  const { code } = await context.params;
  const body = await parseBody(request, schema);
  return ok(await testPartner(code, body.operation, body.sample, body.ref ?? null));
});
