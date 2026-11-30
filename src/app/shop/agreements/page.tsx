import { redirect } from "next/navigation";

import { AgreementsSigner } from "@/components/agreements/agreements-signer";
import { EmptyState, LinkButton, PageHeader } from "@/components/ui";
import { activeShop } from "@/server/active-shop";
import { getCurrentUser } from "@/server/authz/guards";
import { registrationAcceptAllowed } from "@/server/legal-agreements/signing";
import { registrationFeeDue } from "@/server/services/registration-fee-payment";
import { listShopsForOwner } from "@/server/services/shops";

export const metadata = { title: "My Agreements" };
export const dynamic = "force-dynamic";

/**
 * My Agreements (docs/seller-agreements-2026-11): sign the shop's personalised Seller SLA (and, for medical
 * shops, the Merchant Onboarding Agreement), and download the signed copies with their Verify links.
 */
export default async function MyAgreementsPage({ searchParams }: { searchParams: Promise<{ shop?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  const shops = await listShopsForOwner(user.id);
  if (shops.length === 0) {
    return (
      <>
        <PageHeader title="My Agreements" />
        <EmptyState title="You haven't registered a shop yet" />
      </>
    );
  }
  const shop = await activeShop(shops, (await searchParams).shop);
  // Owner 30-Nov-2026: a registration's first signature is accepted with the name and ticks (no second code); the
  // fee can then be paid straight away.
  const acceptWithoutCode = await registrationAcceptAllowed(shop.id).catch(() => false);
  const feeDue = registrationFeeDue(shop) > 0;
  return (
    <div className="mx-auto max-w-4xl space-y-4">
      <PageHeader
        title={`My Agreements — ${shop.name}`}
        description="Your agreements with gokesari.com, prepared from your shop's own details and licences, in English, मराठी and हिंदी."
      />
      <AgreementsSigner apiBase={`/api/shops/${shop.id}/agreements`} registrationAccept={acceptWithoutCode} />
      {feeDue ? (
        <LinkButton href={`/shop/registration-fee?shop=${shop.id}`} className="w-full" data-testid="agreements-to-fee">
          After accepting: pay the registration fee
        </LinkButton>
      ) : null}
    </div>
  );
}
