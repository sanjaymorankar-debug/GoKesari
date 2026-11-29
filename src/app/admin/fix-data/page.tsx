import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui";
import { FixDataQueue } from "@/components/ux-audit/fix-data-queue";
import { getCurrentUser } from "@/server/authz/guards";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { fixCounts, listFixes } from "@/server/ux-audit/data-fix";

export const metadata = { title: "Fix data" };
export const dynamic = "force-dynamic";

/** docs/ux-audit-2026-11: proposed corrections to shop records and the product master; applied one by one, each undoable. */
export default async function FixDataPage({ searchParams }: { searchParams: Promise<{ view?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  if (!can(user.role, PERMISSIONS.SHOP_UPDATE_ANY) && !can(user.role, PERMISSIONS.PRODUCT_APPROVE)) redirect("/");
  const view = (await searchParams).view === "applied" ? "APPLIED" : "OPEN";
  const [rows, counts] = await Promise.all([listFixes(view), fixCounts()]);
  return (
    <div className="mx-auto max-w-5xl">
      <PageHeader
        title="Fix data"
        description="Corrections the daily check found in shop records and the product master. Nothing changes until you apply a fix; the old value is kept, so every applied fix can be undone."
      />
      <FixDataQueue
        view={view}
        counts={counts}
        rows={rows.map((r) => ({
          id: r.id,
          kind: r.kind,
          entityType: r.entityType,
          entityId: r.entityId,
          entityName: r.entityName,
          field: r.field,
          oldValue: r.oldValue,
          newValue: r.newValue,
          reason: r.reason,
          decidedAt: r.decidedAt ? r.decidedAt.toISOString() : null,
        }))}
      />
    </div>
  );
}
