import { redirect } from "next/navigation";

import { ROLE_LABEL } from "@/components/role-switcher";
import { SwitchRoleButton } from "@/components/seller/switch-role-button";
import { Card, LinkButton, PageHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/authz/guards";
import { listUserRoles } from "@/server/services/roles";

export const metadata = { title: "Switch role" };
export const dynamic = "force-dynamic";

/**
 * QA D-130: a Seller Central page that the active role may not open sends here (not silently home) when the
 * user holds a role that may — usually an owner acting as a customer. The page says why and offers the switch.
 */
export default async function SwitchRolePage({ searchParams }: { searchParams: Promise<{ role?: string; next?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  const { role, next } = await searchParams;
  const held = await listUserRoles(user.id).catch(() => [user.role]);
  const back = next && next.startsWith("/shop") && !next.startsWith("//") ? next : "/shop";
  // Only a role the user holds can be chosen; the active one needs no switch.
  if (!role || !held.includes(role as (typeof held)[number])) redirect("/shop");
  if (role === user.role) redirect(back);
  const label = ROLE_LABEL[role] ?? role;
  const current = ROLE_LABEL[user.role] ?? user.role;
  return (
    <div className="mx-auto max-w-xl py-6">
      <PageHeader title={`Switch to ${label}`} description={`You are using GoKesari as ${current}. This Seller Central page opens in your ${label.toLowerCase()} role.`} />
      <Card className="space-y-4" data-testid="switch-role">
        <p className="text-sm text-ink-700">
          Your shop&apos;s finance, wallet, marketing, offers and product upload pages belong to the {label.toLowerCase()} role. Switch now and the page opens; you can switch back at any time from &quot;Acting as&quot; in the top bar.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <SwitchRoleButton role={role} label={label} next={back} />
          <LinkButton href="/" variant="secondary">
            Not now
          </LinkButton>
        </div>
      </Card>
    </div>
  );
}
