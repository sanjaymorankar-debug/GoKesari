import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { Alert, Card, PageHeader, inputClass } from "@/components/ui";
import { getCurrentUser } from "@/server/authz/guards";
import { db } from "@/server/db";
import { dealers, superFranchisees } from "@/server/db/schema";
import { earningsReport, rateOf, type PeriodPreset } from "@/server/dealers/earnings-report";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { and, asc, eq } from "drizzle-orm";

export const metadata = { title: "Commission earnings report" };
export const dynamic = "force-dynamic";

const rupees = (p: number) => `₹${(p / 100).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const PRESETS: [PeriodPreset, string][] = [
  ["month", "This month"],
  ["quarter", "This quarter (FY)"],
  ["year", "This financial year"],
  ["custom", "From / to dates"],
];

/**
 * Admin → Dealers → Earnings report (owner, 29-Nov-2026): what every dealer, his super dealer and GoKesari earned in
 * a period, with GST on fees and the TDS deducted. Admin and operator; CSV download.
 */
export default async function EarningsReportPage({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin?callbackUrl=/admin/dealers/earnings");
  if (user.role !== "ADMIN" && user.role !== "OPERATOR") redirect("/");
  if (!(await isFeatureEnabled("dealer_programme_enabled"))) notFound();
  const sp = await searchParams;
  const preset = (PRESETS.map((x) => x[0]) as string[]).includes(sp.preset ?? "") ? (sp.preset as PeriodPreset) : "month";
  const filter = { preset, from: sp.from ?? null, to: sp.to ?? null, dealerId: sp.dealerId || null, superDealerId: sp.superDealerId || null };
  const [dealerList, superList] = await Promise.all([
    db.select({ id: dealers.id, name: dealers.legalName, status: dealers.status }).from(dealers).where(eq(dealers.isInternal, false)).orderBy(asc(dealers.legalName)),
    db.select({ id: dealers.id, name: dealers.legalName }).from(superFranchisees).innerJoin(dealers, eq(dealers.id, superFranchisees.dealerId)).where(and(eq(superFranchisees.status, "ACTIVE"))).orderBy(asc(dealers.legalName)),
  ]);
  let report: Awaited<ReturnType<typeof earningsReport>> | null = null;
  let error: string | null = null;
  try {
    report = await earningsReport(filter);
  } catch (e) {
    error = e instanceof Error ? e.message : "Could not make the report.";
  }
  const qs = new URLSearchParams(Object.entries({ ...filter, preset }).filter(([, v]) => v).map(([k, v]) => [k, String(v)]));
  const t = report?.totals;
  return (
    <div className="mx-auto max-w-6xl space-y-4 px-4 py-6">
      <Link href="/admin/dealers" className="inline-flex min-h-11 items-center text-sm font-semibold text-kesari-800 hover:underline">
        ← Dealers
      </Link>
      <PageHeader title="Commission earnings report" description="What each dealer, his super dealer and GoKesari earned in a period, with GST on fees and TDS deducted. Amounts by the date they were earned: fees and the commission on them by the fee's payment date (also when the commission was booked later), order commission by delivery date." />
      <Card className="p-4">
        <form method="get" className="grid gap-3 sm:grid-cols-5" data-testid="earnings-filters">
          <label className="text-sm">
            Period
            <select className={inputClass} name="preset" defaultValue={preset}>
              {PRESETS.map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            From (for dates)
            <input className={inputClass} type="date" name="from" defaultValue={sp.from ?? ""} />
          </label>
          <label className="text-sm">
            To (for dates)
            <input className={inputClass} type="date" name="to" defaultValue={sp.to ?? ""} />
          </label>
          <label className="text-sm">
            Dealer
            <select className={inputClass} name="dealerId" defaultValue={filter.dealerId ?? ""}>
              <option value="">All dealers</option>
              {dealerList.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                  {d.status !== "APPROVED" ? ` (${d.status.toLowerCase()})` : ""}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm">
            Super dealer&apos;s team
            <select className={inputClass} name="superDealerId" defaultValue={filter.superDealerId ?? ""}>
              <option value="">Any</option>
              {superList.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          <div className="flex flex-wrap items-center gap-3 sm:col-span-5">
            <button className="min-h-11 rounded-lg bg-kesari-700 px-4 font-semibold text-white" type="submit" data-testid="earnings-generate">
              Generate report
            </button>
            {report ? (
              <a className="inline-flex min-h-11 items-center font-semibold text-kesari-800 underline" href={`/api/admin/dealer-earnings-report?${qs.toString()}&format=csv`}>
                Download CSV
              </a>
            ) : null}
          </div>
        </form>
      </Card>
      {error ? <Alert tone="danger">{error}</Alert> : null}
      {report && t ? (
        <>
          <p className="text-sm text-ink-700" data-testid="earnings-period">
            <strong>{report.period.label}</strong> · {report.scope}
          </p>
          <div className="grid gap-3 sm:grid-cols-4" data-testid="earnings-summary">
            <Card className="p-4">
              <p className="text-xs text-ink-600">Total earned (as dealer + as super dealer)</p>
              <p className="text-2xl font-bold text-ink-900">{rupees(t.totalEarnedPaise)}</p>
              <p className="text-xs text-ink-600">
                TDS {report.tdsRateBp / 100}% {rupees(t.reportTdsPaise)} · net payable {rupees(t.netPayablePaise)}
              </p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-ink-600">Dealer{report.rows.length > 1 ? "s" : ""} earned</p>
              <p className="text-2xl font-bold text-ink-900">{rupees(t.dealerEarnedPaise)}</p>
              <p className="text-xs text-ink-600">TDS deducted {rupees(t.dealerTdsPaise)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-ink-600">Super dealer earned (extra, paid by GoKesari)</p>
              <p className="text-2xl font-bold text-ink-900">{rupees(t.superEarnedPaise)}</p>
              <p className="text-xs text-ink-600">TDS deducted {rupees(t.superTdsPaise)}</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-ink-600">GoKesari earned (after all commission)</p>
              <p className="text-2xl font-bold text-ink-900">{rupees(t.gokesariEarnedPaise)}</p>
              <p className="text-xs text-ink-600">
                GST collected on fees {rupees(t.gstOnFeesPaise)}
                {t.otherEarnedPaise ? ` · zone franchise owners ${rupees(t.otherEarnedPaise)}` : ""}
              </p>
            </Card>
          </div>
          <Card className="overflow-x-auto p-4">
            <table className="w-full text-left text-sm" data-testid="earnings-table">
              <thead>
                <tr className="border-b border-cream-200 text-xs text-ink-600">
                  <th className="p-1">Dealer</th>
                  <th className="p-1">Super dealer</th>
                  <th className="p-1 text-right">Shops</th>
                  <th className="p-1 text-right">Fees incl. GST</th>
                  <th className="p-1 text-right">Order commission</th>
                  <th className="p-1 text-right">Dealer earned</th>
                  <th className="p-1 text-right">Super dealer earned</th>
                  <th className="p-1 text-right">Earned as super dealer</th>
                  <th className="p-1 text-right">Total earned</th>
                  <th className="p-1 text-right">TDS {report.tdsRateBp / 100}%</th>
                  <th className="p-1 text-right">Net payable</th>
                  <th className="p-1 text-right">Paid out</th>
                  <th className="p-1 text-right">Still due</th>
                  <th className="p-1 text-right">GoKesari earned</th>
                  <th className="p-1 text-right">GST on fees</th>
                  <th className="p-1 text-right">TDS dealer</th>
                  <th className="p-1 text-right">TDS super</th>
                </tr>
              </thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.dealerId ?? "direct"} className="border-b border-cream-100">
                    <td className="p-1">
                      {r.dealerId ? <Link className="underline" href={`/admin/dealers/earnings?${new URLSearchParams({ ...Object.fromEntries(qs), dealerId: r.dealerId }).toString()}`}>{r.dealerName}</Link> : r.dealerName}
                      {r.dealerCode ? <span className="text-xs text-ink-600"> · {r.dealerCode}</span> : null}
                    </td>
                    <td className="p-1">{r.superDealerName ?? "—"}</td>
                    <td className="p-1 text-right">{r.shops}</td>
                    <td className="p-1 text-right">{rupees(r.feesReceivedPaise)}</td>
                    <td className="p-1 text-right">{rupees(r.orderCommissionPaise)}</td>
                    <td className="p-1 text-right font-semibold">{rupees(r.dealerEarnedPaise)}</td>
                    <td className="p-1 text-right font-semibold">{rupees(r.superEarnedPaise)}</td>
                    <td className="p-1 text-right font-semibold">{r.asSuperPaise ? rupees(r.asSuperPaise) : "—"}</td>
                    <td className="p-1 text-right font-semibold">{rupees(r.totalEarnedPaise)}</td>
                    <td className="p-1 text-right">{rupees(r.reportTdsPaise)}</td>
                    <td className="p-1 text-right font-semibold">{rupees(r.netPayablePaise)}</td>
                    <td className="p-1 text-right">{rupees(r.paidPaise)}</td>
                    <td className="p-1 text-right">{rupees(r.dealerEarnedPaise + r.asSuperPaise - r.paidPaise)}</td>
                    <td className="p-1 text-right font-semibold">{rupees(r.gokesariEarnedPaise)}</td>
                    <td className="p-1 text-right">{rupees(r.gstOnFeesPaise)}</td>
                    <td className="p-1 text-right">{rupees(r.dealerTdsPaise)}</td>
                    <td className="p-1 text-right">{rupees(r.superTdsPaise)}</td>
                  </tr>
                ))}
                {!report.rows.length ? (
                  <tr>
                    <td className="p-2 text-ink-600" colSpan={17}>
                      Nothing earned in this period.
                    </td>
                  </tr>
                ) : null}
                <tr className="font-bold">
                  <td className="p-1">Total</td>
                  <td className="p-1" />
                  <td className="p-1 text-right">{t.shops}</td>
                  <td className="p-1 text-right">{rupees(t.feesReceivedPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.orderCommissionPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.dealerEarnedPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.superEarnedPaise)}</td>
                  <td className="p-1 text-right">{t.asSuperPaise ? rupees(t.asSuperPaise) : "—"}</td>
                  <td className="p-1 text-right">{rupees(t.totalEarnedPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.reportTdsPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.netPayablePaise)}</td>
                  <td className="p-1 text-right">{rupees(t.paidPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.dealerEarnedPaise + t.asSuperPaise - t.paidPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.gokesariEarnedPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.gstOnFeesPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.dealerTdsPaise)}</td>
                  <td className="p-1 text-right">{rupees(t.superTdsPaise)}</td>
                </tr>
              </tbody>
            </table>
          </Card>
          {report.shops ? (
            <Card className="overflow-x-auto p-4">
              <h2 className="mb-2 font-semibold">Shop by shop</h2>
              <table className="w-full text-left text-sm" data-testid="earnings-shops">
                <thead>
                  <tr className="border-b border-cream-200 text-xs text-ink-600">
                    <th className="p-1">Shop</th>
                    <th className="p-1">Fee paid on</th>
                    <th className="p-1 text-right">Fees before GST</th>
                    <th className="p-1 text-right">GST</th>
                    <th className="p-1 text-right">Order commission</th>
                    <th className="p-1 text-right">Dealer</th>
                    <th className="p-1 text-right">Of which paid</th>
                    <th className="p-1 text-right">Super dealer</th>
                    <th className="p-1 text-right">GoKesari</th>
                  </tr>
                </thead>
                <tbody>
                  {report.shops.map((s) => (
                    <tr key={s.shopId} className="border-b border-cream-100">
                      <td className="p-1">
                        {s.shopName}
                        {s.shopCode ? <span className="text-xs text-ink-600"> · {s.shopCode}</span> : null}
                      </td>
                      <td className="p-1">{s.feePaidOn ?? "—"}</td>
                      <td className="p-1 text-right">{rupees(s.feesBasePaise)}</td>
                      <td className="p-1 text-right">{rupees(s.gstOnFeesPaise)}</td>
                      <td className="p-1 text-right">{rupees(s.orderCommissionPaise)}</td>
                      <td className="p-1 text-right">{rupees(s.dealerEarnedPaise)}</td>
                      <td className="p-1 text-right">{rupees(s.dealerPaidPaise)}</td>
                      <td className="p-1 text-right">{rupees(s.superEarnedPaise)}</td>
                      <td className="p-1 text-right">{rupees(s.gokesariEarnedPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
          {report.superShops ? (
            <Card className="overflow-x-auto p-4">
              <h2 className="mb-2 font-semibold">Earned as super dealer (his team&apos;s shops)</h2>
              <table className="w-full text-left text-sm" data-testid="earnings-super-shops">
                <thead>
                  <tr className="border-b border-cream-200 text-xs text-ink-600">
                    <th className="p-1">Team dealer</th>
                    <th className="p-1">Shop</th>
                    <th className="p-1">Fee paid on</th>
                    <th className="p-1 text-right">Fee before GST</th>
                    <th className="p-1 text-right">Rate</th>
                    <th className="p-1 text-right">Amount</th>
                    <th className="p-1 text-right">Of which paid</th>
                  </tr>
                </thead>
                <tbody>
                  {report.superShops.map((s) => (
                    <tr key={`${s.shopId ?? "fee"}-${s.teamDealerName ?? ""}`} className="border-b border-cream-100">
                      <td className="p-1">{s.teamDealerName ?? "—"}</td>
                      <td className="p-1">
                        {s.shopName}
                        {s.shopCode ? <span className="text-xs text-ink-600"> · {s.shopCode}</span> : null}
                      </td>
                      <td className="p-1">{s.feePaidOn ?? "—"}</td>
                      <td className="p-1 text-right">{s.feeBasePaise ? rupees(s.feeBasePaise) : "—"}</td>
                      <td className="p-1 text-right">{rateOf(s.amountPaise, s.feeBasePaise) || "—"}</td>
                      <td className="p-1 text-right">{rupees(s.amountPaise)}</td>
                      <td className="p-1 text-right">{rupees(s.paidPaise)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </Card>
          ) : null}
          <p className="text-xs text-ink-600">
            GoKesari earned = fees before GST + GoKesari&apos;s order commission − every commission shown. &quot;Earned as super dealer&quot; is the same money as &quot;Super dealer earned&quot; on his team dealers&apos; rows, shown on his own row too; it is not added twice. Reversed commission is left out. TDS here = the rate in Admin → Business rules → commissionReportTds on the total earned (display only; a payout&apos;s actual TDS comes from Admin → TDS on commission). Paid out = commission with status paid; the rest (earned, approved, on hold) is still due. The dealer&apos;s weekly / monthly statements count by the date an entry was booked, so a commission booked late shows there in the later week / month. TDS = deducted on payouts paid in the period (a super dealer&apos;s payout covers his whole team). A shop counts for the dealer it is with now.
          </p>
        </>
      ) : null}
    </div>
  );
}
