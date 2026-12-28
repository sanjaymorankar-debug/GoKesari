import Link from "next/link";
import { redirect } from "next/navigation";

import { Pager, paginate } from "@/components/board/list-tabs";
import { SocietyDecisionButtons } from "@/components/society-actions";
import { Card, EmptyState, PageHeader, StatusBadge } from "@/components/ui";
import { getCurrentUser } from "@/server/authz/guards";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { listSocietiesForReview } from "@/server/services/societies";

export const metadata = { title: "Societies" };
export const dynamic = "force-dynamic";

const STATUSES = ["APPLIED", "VERIFIED", "SUSPENDED", "REJECTED"] as const;
/** QA D-141: a page of societies at a time (one-screen rule on a phone), not one long list. */
const PAGE_SIZE = 20;

/** Operations: society verification queue and directory (GS-044). */
export default async function AdminSocietiesPage({ searchParams }: { searchParams: Promise<{ status?: string; page?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  if (!can(user.role, PERMISSIONS.SOCIETY_MANAGE_ANY)) redirect("/");
  const { status, page } = await searchParams;
  const current = (STATUSES as readonly string[]).includes(status ?? "") ? (status as (typeof STATUSES)[number]) : "APPLIED";
  const all = await listSocietiesForReview(current);
  const { rows, page: pageNo, pageCount } = paginate(all, page, PAGE_SIZE);

  return (
    <>
      <PageHeader title="Societies" description="Verify new societies; suspend or reinstate existing ones." />
      <nav className="mb-4 flex flex-wrap gap-2 text-sm">
        {STATUSES.map((s) => (
          <Link
            key={s}
            href={`/admin/societies?status=${s}`}
            className={`inline-flex min-h-11 items-center rounded-lg border px-3 py-1 ${s === current ? "border-kesari-400 bg-kesari-50" : "border-cream-200"}`}
          >
            {s.toLowerCase()}
          </Link>
        ))}
      </nav>
      {all.length === 0 ? (
        <EmptyState title={`No ${current.toLowerCase()} societies.`} />
      ) : (
        <Card className="divide-y divide-cream-100">
          {rows.map(({ society: s, members }) => (
            <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
              <div>
                <Link href={`/society/${s.id}`} className="font-medium text-ink-900 underline">
                  {s.name}
                </Link>
                <p className="text-xs text-ink-500">
                  {[s.addressLine1, s.area, s.city].filter(Boolean).join(", ")} {s.pincode} · {members} active members
                  {s.rejectionReason ? ` · ${s.rejectionReason}` : ""}
                </p>
                {s.authorisedPersonName || s.proofType ? (
                  // docs/flows-v3/wave5.md (flag flow_f15): what the application gave, for the review.
                  <p className="text-xs text-ink-700" data-testid="society-application-details">
                    {s.authorisedPersonName ? `Authorised: ${s.authorisedPersonName}${s.authorisedPersonRole ? ` (${s.authorisedPersonRole})` : ""}` : ""}
                    {s.flatCount ? ` · ${s.flatCount} flats` : ""}
                    {s.proofType ? ` · ${s.proofType === "REGISTRATION_CERTIFICATE" ? "Registration certificate" : "Committee letter"}` : ""}
                    {s.proofNumber ? ` no. ${s.proofNumber}` : ""}
                    {s.proofImageUrl ? (
                      <>
                        {" · "}
                        <a href={s.proofImageUrl} target="_blank" rel="noreferrer" className="underline">
                          view document
                        </a>
                      </>
                    ) : null}
                  </p>
                ) : null}
              </div>
              <span className="flex items-center gap-2">
                <StatusBadge status={s.status} />
                <SocietyDecisionButtons societyId={s.id} status={s.status} />
              </span>
            </div>
          ))}
        </Card>
      )}
      <Pager lang="en" page={pageNo} pageCount={pageCount} hrefFor={(n) => `/admin/societies?status=${current}&page=${n}`} />
    </>
  );
}
