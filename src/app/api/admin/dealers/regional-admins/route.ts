/**
 * docs/dealer-platform (brief §15, Regional Admin): GET lists every Regional Admin with his states / districts
 * (admins and operators); PUT { userId, codes } sets them (ADMIN only, audited). A Regional Admin then approves,
 * suspends and moves only the dealers in those areas (src/server/dealers/staff-access.ts).
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { forbidden } from "@/lib/errors";
import { ok, parseBody, route } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { listRegionalAdmins, setRegionScope } from "@/server/dealers/staff-access";

export const dynamic = "force-dynamic";

export const GET = route(async () => {
  const user = await requireUser();
  if (user.role !== "ADMIN" && user.role !== "OPERATOR") throw forbidden();
  return ok({ regionalAdmins: await listRegionalAdmins() });
});

export const PUT = route(async (request: NextRequest) => {
  const user = await requireUser();
  // D-183: refused before the body is read (403, not 422, for a customer or shop owner).
  if (user.role !== "ADMIN") throw forbidden("Only an admin can set a Regional Admin's regions.");
  const body = await parseBody(request, z.object({ userId: z.string().uuid(), codes: z.array(z.string().trim().max(24)).max(100) }));
  const codes = await setRegionScope({ id: user.id, role: user.role }, body.userId, body.codes);
  return ok({ userId: body.userId, codes });
});
