/**
 * docs/shop-staff-duty-2026-11 (rule shopStaffDuty): a shop's own delivery person's On duty switch.
 * GET — my duty state; PATCH — "on" (with the phone's location), "off", or "location" (the heartbeat
 * while on duty). The signed-in account's verified mobile picks the staff rows; nobody else's.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { ok, parseBody, route } from "@/server/api/handler";
import { RATE_LIMITS, enforceRateLimit } from "@/server/api/rate-limit";
import { requireUser } from "@/server/authz/guards";
import { getMyDuty, reportStaffLocation, setMyDuty } from "@/server/delivery/staff-duty";

const point = { latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180) };
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("on"), ...point }),
  z.object({ action: z.literal("location"), ...point }),
  z.object({ action: z.literal("off") }),
]);

export const GET = route(async () => {
  const user = await requireUser();
  return ok(await getMyDuty(user.id));
});

export const PATCH = route(async (request: NextRequest) => {
  const user = await requireUser();
  enforceRateLimit(`staff-duty:${user.id}`, RATE_LIMITS.MUTATION);
  const body = await parseBody(request, schema);
  if (body.action === "on") return ok(await setMyDuty(user.id, { onDuty: true, latitude: body.latitude, longitude: body.longitude }));
  if (body.action === "off") return ok(await setMyDuty(user.id, { onDuty: false }));
  return ok(await reportStaffLocation(user.id, body.latitude, body.longitude));
});
