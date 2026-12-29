/**
 * SBI's result file for a batch's bank file (PAYOUT_MANAGE; docs/shop-payout-mon-thu-2026-12).
 * POST multipart: file, apply=1 records it (paid with the UTR, or failed); without apply it only says
 * what would be recorded.
 */
import type { NextRequest } from "next/server";

import { notFound, validationFailed } from "@/lib/errors";
import { ok, route, type RouteContext } from "@/server/api/handler";
import { requirePermission } from "@/server/authz/guards";
import { PERMISSIONS } from "@/server/authz/permissions";
import { importPayoutResult } from "@/server/payouts/batches";
import { isUuid } from "@/server/payouts/http";

export const POST = route(async (request: NextRequest, context: RouteContext<{ id: string }>) => {
  const user = await requirePermission(PERMISSIONS.PAYOUT_MANAGE);
  const { id } = await context.params;
  if (!isUuid(id)) throw notFound("Payout batch");
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) throw validationFailed("Choose SBI's result file (.xlsx, .csv or .txt).");
  return ok(await importPayoutResult(id, { file: Buffer.from(await file.arrayBuffer()), filename: file.name, apply: form?.get("apply") === "1" }, user));
});
