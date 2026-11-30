import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { RegionalAdminAreas } from "@/components/dealer/regional-admin-areas";
import { PageHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/authz/guards";
import { listRegionalAdmins } from "@/server/dealers/staff-access";
import { listStates } from "@/server/services/geo-areas";
import { isFeatureEnabled } from "@/server/services/feature-flags";

export const metadata = { title: "Regional Admin areas" };
export const dynamic = "force-dynamic";

/** Admin → Dealers → Regional Admin areas (brief §15): the states / districts each Regional Admin works in. */
export default async function RegionalAdminAreasPage() {
  if (!(await isFeatureEnabled("dealer_programme_enabled"))) notFound();
  const user = await getCurrentUser();
  if (!user) redirect("/signin?callbackUrl=/admin/dealers/regions");
  if (user.role !== "ADMIN" && user.role !== "OPERATOR") redirect("/");
  const [rows, states] = await Promise.all([listRegionalAdmins(), listStates()]);
  return (
    <div className="mx-auto max-w-5xl space-y-4 px-4 py-6">
      <Link href="/admin/dealers" className="inline-flex min-h-11 items-center text-sm font-semibold text-kesari-800 hover:underline">
        ← Dealers
      </Link>
      <PageHeader title="Regional Admin areas" description="A Regional Admin approves, suspends and moves only the dealers in the states or districts set here. With no areas set, they see no dealers. Only an admin can change them; every change is logged." />
      <RegionalAdminAreas rows={rows} states={states.map((s) => ({ code: s.code, name: s.name }))} isAdmin={user.role === "ADMIN"} />
    </div>
  );
}
