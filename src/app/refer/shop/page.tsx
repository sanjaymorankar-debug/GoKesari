import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { ReferralShareButtons } from "@/components/referral-sharing/share-buttons";
import { Card, PageHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/authz/guards";
import { getPreferredLang } from "@/server/preferred-lang";
import { referralSharingOn, shopInviteTarget } from "@/server/services/referral-links";

export const metadata = { title: "Invite shop" };
export const dynamic = "force-dynamic";

/**
 * Owner, 15-Dec-2026: dealers, franchisees and super franchisees (and shops promoted to one) invite shops from here.
 * Their own dealer / franchise code goes into the link; the shop owner signs in, opens shop registration with the
 * code filled in and registers as a seller. Everyone else goes to Invite friends.
 */
export default async function InviteShopPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  const target = await shopInviteTarget(user.id);
  if (!target) redirect("/refer");
  const [hdrs, sharing, lang] = await Promise.all([headers(), referralSharingOn(), getPreferredLang(user.id)]);
  const host = hdrs.get("x-forwarded-host") ?? hdrs.get("host") ?? "gokesari.com";
  const origin = `${hdrs.get("x-forwarded-proto") ?? "https"}://${host}`;
  const link = sharing ? `${origin}/r/${target.code}` : `${origin}/shop/register?ref=${target.code}`;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title="Invite shop" description="Share your link with a shop owner. It opens shop registration with your code filled in, and they register as a seller." />
      <Card className="space-y-3 p-4" data-testid="invite-shops">
        <span className="inline-block rounded-lg border border-dashed border-kesari-400 bg-kesari-50 px-4 py-2 font-mono text-lg font-semibold tracking-wider text-kesari-800" data-testid="my-referral-code">
          {target.code}
        </span>
        {sharing ? <ReferralShareButtons code={target.code} who={target.referrerName ?? "A friend"} audience="shop-owner" origin={origin} lang={lang} /> : null}
        <p className="break-all text-xs text-ink-500">{link}</p>
      </Card>
    </div>
  );
}
