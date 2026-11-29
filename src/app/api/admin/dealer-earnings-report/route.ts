/**
 * Commission earnings report (owner, 29-Nov-2026). ADMIN or OPERATOR, read-only.
 *   GET ?preset=month|quarter|year|custom&from=&to=&dealerId=&superDealerId=[&format=csv]
 * src/server/dealers/earnings-report.ts.
 */
import { NextResponse, type NextRequest } from "next/server";

import { ok, route } from "@/server/api/handler";
import { requireRole } from "@/server/authz/guards";
import { requireDealerProgramme } from "@/server/dealers/http";
import { earningsReport, earningsReportCsv, type PeriodPreset } from "@/server/dealers/earnings-report";

export const dynamic = "force-dynamic";

const PRESETS: PeriodPreset[] = ["month", "quarter", "year", "custom"];

export const GET = route(async (request: NextRequest) => {
  await requireDealerProgramme();
  await requireRole("ADMIN", "OPERATOR");
  const p = request.nextUrl.searchParams;
  const preset = (PRESETS as string[]).includes(p.get("preset") ?? "") ? (p.get("preset") as PeriodPreset) : "month";
  const report = await earningsReport({ preset, from: p.get("from"), to: p.get("to"), dealerId: p.get("dealerId"), superDealerId: p.get("superDealerId") });
  if (p.get("format") === "csv") {
    const name = `gokesari-commission-${report.period.from}-to-${report.period.to}.csv`;
    return new NextResponse(earningsReportCsv(report), { headers: { "content-type": "text/csv; charset=utf-8", "content-disposition": `attachment; filename="${name}"`, "cache-control": "private, no-store" } });
  }
  return ok(report);
});
