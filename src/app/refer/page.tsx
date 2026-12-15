import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

import { ApplyReferralCode, ReferralShare } from "@/components/referral-panel";
import { Alert, Card, EmptyState, Money, PageHeader } from "@/components/ui";
import { REFERRAL_COOKIE } from "@/lib/customer-referrals";
import { formatPaise } from "@/lib/money";
import { getCurrentUser } from "@/server/authz/guards";
import { canApplyReferralCode, getReferralSummary } from "@/server/services/customer-referrals";
import { getRule } from "@/server/services/settings";
import { referralSharingOn, shopInviteTarget } from "@/server/services/referral-links";
import { ReferralShareButtons } from "@/components/referral-sharing/share-buttons";
import { getPreferredLang } from "@/server/preferred-lang";
import { ShopReferralCard } from "@/components/shop-referrals/shop-referral-card";
import { db } from "@/server/db";
import { shops } from "@/server/db/schema";
import { shopReferralSummary } from "@/server/services/shop-referrals";
import { and, asc, eq, isNull } from "drizzle-orm";

export const metadata = { title: "Refer a friend" };
export const dynamic = "force-dynamic";

/** F11: the customer's referral code and link, results, and applying a friend's code. */
export default async function ReferPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  // Owner, 15-Dec-2026: dealers and franchisees invite shops — their link opens shop registration.
  const shopInvite = await shopInviteTarget(user.id);
  if (shopInvite) return <InviteShops userId={user.id} code={shopInvite.code} who={shopInvite.referrerName} />;
  // Owner, 15-Dec-2026: each kind of account shares its own code, under its own policy — a dealer or franchisee
  // the dealer code (rule: dealer commission), a shop owner the shop's code (rule shopReferrals), anyone else
  // the customer code (rule customerReferrals).
  const liveShops = await db
    .select({ id: shops.id, name: shops.name })
    .from(shops)
    .where(and(eq(shops.ownerId, user.id), eq(shops.status, "APPROVED"), isNull(shops.deletedAt)))
    .orderBy(asc(shops.createdAt))
    .limit(5);
  if (liveShops.length > 0 && (await getRule("shopReferrals")).enabled) return <InviteFromShops liveShops={liveShops} />;
  const rule = await getRule("customerReferrals");
  if (!rule.enabled) {
    return (
      <>
        <PageHeader title="Refer a friend" />
        <EmptyState title="Referral rewards aren't available right now." />
      </>
    );
  }
  const [summary, canApply, jar, hdrs, sharing, lang] = await Promise.all([
    getReferralSummary(user.id),
    canApplyReferralCode(user.id),
    cookies(),
    headers(),
    referralSharingOn(),
    getPreferredLang(user.id),
  ]);
  const host = hdrs.get("x-forwarded-host") ?? hdrs.get("host") ?? "gokesari.com";
  const proto = hdrs.get("x-forwarded-proto") ?? "https";
  const link = `${proto}://${host}/r/${summary.code}`;
  const pendingCode = jar.get(REFERRAL_COOKIE)?.value ?? "";

  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title="Refer a friend" description="Share your code. When a friend's first order is delivered, you both get a reward." />
      <ReferralShare
        code={summary.code}
        link={link}
        share={sharing ? { who: user.name?.trim().split(/\s+/)[0] || "A friend", origin: `${proto}://${host}`, lang } : null}
        rewardText={`You get ${formatPaise(rule.referrerRewardPaise)} and your friend gets ${formatPaise(rule.refereeRewardPaise)} in wallet credit after their first delivered order.`}
      />
      <Card className="grid grid-cols-3 gap-3 p-4 text-center text-sm">
        <div>
          <p className="text-2xl font-semibold text-ink-900">{summary.pending}</p>
          <p className="text-ink-500">Joined, first order pending</p>
        </div>
        <div>
          <p className="text-2xl font-semibold text-ink-900">{summary.rewarded}</p>
          <p className="text-ink-500">Rewarded</p>
        </div>
        <div>
          <p className="text-2xl font-semibold text-ink-900">
            <Money paise={summary.earnedPaise} />
          </p>
          <p className="text-ink-500">Earned</p>
        </div>
      </Card>
      {summary.referredBy ? (
        <Alert tone={summary.referredBy.status === "REWARDED" ? "success" : "info"}>
          {summary.referredBy.status === "PENDING"
            ? "You joined with a friend's code — your reward arrives after your first order is delivered."
            : summary.referredBy.status === "REWARDED"
              ? `You received ${formatPaise(summary.referredBy.rewardPaise ?? 0)} for joining with a friend's code.`
              : "Your friend's referral code could not be rewarded."}
        </Alert>
      ) : canApply ? (
        <ApplyReferralCode initialCode={pendingCode} />
      ) : null}
    </div>
  );
}

async function InviteShops({ userId, code, who }: { userId: string; code: string; who: string | null }) {
  const [hdrs, sharing, lang] = await Promise.all([headers(), referralSharingOn(), getPreferredLang(userId)]);
  const host = hdrs.get("x-forwarded-host") ?? hdrs.get("host") ?? "gokesari.com";
  const origin = `${hdrs.get("x-forwarded-proto") ?? "https"}://${host}`;
  const link = sharing ? `${origin}/r/${code}` : `${origin}/shop/register?ref=${code}`;
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title="Invite friends" description="Your link opens shop registration with your code filled in." />
      <Card className="space-y-3 p-4" data-testid="invite-shops">
        <span className="inline-block rounded-lg border border-dashed border-kesari-400 bg-kesari-50 px-4 py-2 font-mono text-lg font-semibold tracking-wider text-kesari-800" data-testid="my-referral-code">
          {code}
        </span>
        {sharing ? <ReferralShareButtons code={code} who={who ?? "A friend"} audience="shop-owner" origin={origin} lang={lang} /> : null}
        <p className="break-all text-xs text-ink-500">{link}</p>
      </Card>
    </div>
  );
}

async function InviteFromShops({ liveShops }: { liveShops: { id: string; name: string }[] }) {
  const [hdrs, sharing, rule] = await Promise.all([headers(), referralSharingOn(), getRule("shopReferrals")]);
  const host = hdrs.get("x-forwarded-host") ?? hdrs.get("host") ?? "gokesari.com";
  const origin = `${hdrs.get("x-forwarded-proto") ?? "https"}://${host}`;
  const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
  const offer = {
    referred: rule.referredMode === "DISCOUNT" ? `${rule.referredDiscountBp / 100}% off their registration fee` : `${rupees(rule.referredCreditPaise)} welcome credit`,
    referrer: rule.referrerMode === "WALLET_CREDIT" ? `${rupees(rule.referrerCreditPaise)} promotional credit in your shop wallet` : `${rule.referrerExtensionMonths} month(s) more membership`,
  };
  const summaries = await Promise.all(liveShops.map((s) => shopReferralSummary(s.id)));
  return (
    <div className="mx-auto max-w-2xl space-y-4">
      <PageHeader title="Invite friends" description="Share your shop's code. A shop that registers with it opens shop registration with the code filled in." />
      {liveShops.map((s, i) =>
        summaries[i].code ? (
          <ShopReferralCard key={s.id} code={summaries[i].code!} link={`${origin}/r/${summaries[i].code}`} offer={offer} summary={summaries[i]} shareAs={sharing ? { who: s.name, origin } : null} />
        ) : null,
      )}
    </div>
  );
}
