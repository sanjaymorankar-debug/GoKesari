import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { PartnerSetupEditor } from "@/components/delivery-partner-setup";
import { PageHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/authz/guards";
import { canConfigureDelivery } from "@/server/delivery/access";
import { CONNECTOR_PRESETS } from "@/server/delivery/connector/presets";
import { getPartnerSetup, listPresets } from "@/server/delivery/partner-setup";
import { getRule } from "@/server/services/settings";

import { DeliveryNav } from "../../delivery-nav";

export const dynamic = "force-dynamic";
export const metadata = { title: "Partner API setup" };

/** docs/delivery-partner-hub-2026-11: one delivery partner's API setup, credentials, coverage, approval and test console. */
export default async function PartnerSetupPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  if (!canConfigureDelivery(user.role)) notFound();
  const view = await getPartnerSetup(code).catch(() => null);
  if (!view) notFound();
  const { requireSecondAdmin } = await getRule("deliveryPartnerSetup");
  const preset = CONNECTOR_PRESETS.find((p) => p.code === view.code);
  return (
    <div className="space-y-4">
      <PageHeader title={`${view.name} — API setup`} description="Set up a delivery partner's API without code. Changes go live after a second admin approves them." />
      <DeliveryNav current="partner-setup" />
      <p className="text-sm">
        <Link href="/admin/delivery/partner-setup" className="underline">
          ← All partners
        </Link>
      </p>
      {preset ? (
        <div className="rounded-lg border border-cream-200 bg-cream-50 p-3 text-sm">
          <p className="font-medium">To do at {preset.name}&apos;s end</p>
          <ul className="ml-5 list-disc text-ink-700">
            {preset.partnerSideSteps.map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
        </div>
      ) : null}
      <PartnerSetupEditor
        view={view}
        me={user.id}
        requireSecondAdmin={requireSecondAdmin}
        presets={listPresets()}
        presetConfigs={Object.fromEntries(CONNECTOR_PRESETS.map((p) => [p.key, p.config]))}
      />
    </div>
  );
}
