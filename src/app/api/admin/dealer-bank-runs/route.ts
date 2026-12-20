/**
 * Dealer commission through SBI (docs/dealer-sbi-payout-2026-12; rule dealerBankRun). ADMIN only, audited.
 *
 * GET ?runId=&part=all|sbi|other|beneficiaries → the payment file, or the beneficiaries new to SBI (full account numbers)
 * POST json { action } → approveAll · create · paid {itemId, utr} · rejected {itemId, reason} · cancel {runId, reason, bankDidNotPay}
 * POST multipart file, apply=1 → the bank's result file; without apply it only says what would be recorded
 */
import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";

import { validationFailed } from "@/lib/errors";
import { ok, parseBody, parseQuery, route } from "@/server/api/handler";
import { requireRole } from "@/server/authz/guards";
import { approveAllDrafts, bankRunFile, cancelBankRun, createBankRun, importBankResult, recordPaid, recordRejected } from "@/server/dealers/bank-run";
import { requireDealerProgramme } from "@/server/dealers/http";

export const dynamic = "force-dynamic";

const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("approveAll") }),
  z.object({ action: z.literal("create") }),
  z.object({ action: z.literal("paid"), itemId: z.string().uuid(), utr: z.string().max(120) }),
  z.object({ action: z.literal("rejected"), itemId: z.string().uuid(), reason: z.string().max(300) }),
  z.object({ action: z.literal("cancel"), runId: z.string().uuid(), reason: z.string().max(300), bankDidNotPay: z.boolean() }),
]);

export const GET = route(async (request: NextRequest) => {
  await requireDealerProgramme();
  const admin = await requireRole("ADMIN");
  const q = parseQuery(request, z.object({ runId: z.string().uuid(), part: z.enum(["all", "sbi", "other", "beneficiaries"]).default("all") }));
  const file = await bankRunFile(q.runId, q.part, admin);
  return new NextResponse(new Uint8Array(file.body), {
    headers: { "content-type": file.contentType, "content-disposition": `attachment; filename="${file.filename}"`, "cache-control": "private, no-store" },
  });
});

export const POST = route(async (request: NextRequest) => {
  await requireDealerProgramme();
  const admin = await requireRole("ADMIN");
  if (request.headers.get("content-type")?.startsWith("multipart/form-data")) {
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File) || file.size === 0) throw validationFailed("Choose SBI's result file (.xlsx, .csv or .txt).");
    return ok(await importBankResult({ file: Buffer.from(await file.arrayBuffer()), filename: file.name, apply: form?.get("apply") === "1" }, admin));
  }
  const body = await parseBody(request, schema);
  switch (body.action) {
    case "approveAll":
      return ok(await approveAllDrafts(admin));
    case "create": {
      const { run, skipped } = await createBankRun(admin);
      return ok({ runId: run.id, runNumber: run.runNumber, payouts: run.itemCount, skipped });
    }
    case "paid":
      await recordPaid(body.itemId, body.utr, admin);
      return ok({ done: true });
    case "rejected":
      await recordRejected(body.itemId, body.reason, admin);
      return ok({ done: true });
    case "cancel":
      await cancelBankRun(body.runId, body, admin);
      return ok({ done: true });
  }
});
