/**
 * POST { pan } — the signed-in approved dealer adds his PAN for commission payouts (or corrects it before it was
 * used). His bank account is the one verified on the bank pages: src/server/dealers/payout-details.ts.
 */
import type { NextRequest } from "next/server";
import { z } from "zod";

import { maskPan } from "@/lib/pan-crypto";
import { ok, parseBody, route } from "@/server/api/handler";
import { requireUser } from "@/server/authz/guards";
import { requireDealerProgramme } from "@/server/dealers/http";
import { saveDealerPan } from "@/server/dealers/payout-details";

export const dynamic = "force-dynamic";

const schema = z.object({ pan: z.string().max(20) });

export const POST = route(async (request: NextRequest) => {
  await requireDealerProgramme();
  const user = await requireUser();
  const { pan } = await parseBody(request, schema);
  const dealer = await saveDealerPan({ id: user.id, role: user.role }, pan);
  return ok({ panMasked: maskPan(dealer.panLast4!) });
});
