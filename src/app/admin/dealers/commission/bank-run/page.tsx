import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { BankRunAdmin } from "@/components/dealer/bank-run-admin";
import { Alert, PageHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/authz/guards";
import { bankRunView } from "@/server/dealers/bank-run";
import { isFeatureEnabled } from "@/server/services/feature-flags";

export const metadata = { title: "Pay commission through SBI" };
export const dynamic = "force-dynamic";

/** Dealer commission from GoKesari's own SBI account (docs/dealer-sbi-payout-2026-12). Admins only. */
export default async function DealerBankRunPage() {
  if (!(await isFeatureEnabled("dealer_programme_enabled"))) notFound();
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  if (user.role !== "ADMIN") redirect("/admin/dealers/commission");
  const view = await bankRunView();
  return (
    <div className="mx-auto max-w-5xl px-4 py-6">
      <Link href="/admin/dealers/commission" className="mb-2 inline-flex min-h-11 items-center text-sm font-semibold text-kesari-800 hover:underline">
        ← Dealer commission
      </Link>
      <PageHeader title="Pay commission through SBI" description="Approve the month's payouts, give SBI one payment file, and record SBI's answer. The money moves only when someone authorises it at SBI." />
      {view.enabled ? <BankRunAdmin view={view} /> : <Alert tone="info">Payment files are switched off. An admin switches them on in Admin → Settings, rule dealerBankRun.</Alert>}
    </div>
  );
}
