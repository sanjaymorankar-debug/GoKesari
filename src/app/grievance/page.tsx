import { GrievanceForm, GrievanceLookup } from "@/components/grievance-form";
import { PageHeader } from "@/components/ui";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta({
  path: "/grievance",
  title: "File a complaint",
  description:
    "File a complaint with GoKesari without an account. You get a ticket number to follow it, and the policy explains how soon we reply.",
});

export default function GrievancePage() {
  return (
    <>
      <PageHeader
        title="File a complaint"
        description="No account needed. You'll get a ticket number to track your complaint. See our full Grievance Redressal policy for response timelines and the Grievance Officer's contact details."
      />
      <div className="grid gap-8 lg:grid-cols-2">
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-500">
            Submit a complaint
          </h2>
          <GrievanceForm />
        </section>
        <section>
          <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-500">
            Check a complaint&apos;s status
          </h2>
          <GrievanceLookup />
        </section>
      </div>
    </>
  );
}
