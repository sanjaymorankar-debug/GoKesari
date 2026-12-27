import type { Metadata, Viewport } from "next";

import { Suspense } from "react";

import { AppInstallPrompt, INSTALL_EVENT_CATCHER } from "@/components/app-install/install-prompt";
import { AppAutoUpdate } from "@/components/app-install/app-auto-update";
import { NavigationFeedback } from "@/components/board/navigation-feedback";
import { OfflineBanner } from "@/components/board/offline-banner";
import { MobileShopNav } from "@/components/home/mobile-shop-nav";
import { RememberReturnTo } from "@/components/remember-return-to";
import { GuestCartMerge } from "@/components/guest-cart/guest-cart-merge";
import { GuestCartProvider } from "@/components/guest-cart/guest-cart-context";
import { PolicyReconsentGate } from "@/components/policy-reconsent-gate";
import { isFeatureEnabled } from "@/server/services/feature-flags";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import { parseStoreLink } from "@/lib/app-install";
import { shortLocationLabel } from "@/lib/location";
import { getCurrentUser } from "@/server/authz/guards";
import { getBoardLang } from "@/server/board-lang";
import { getCustomerLocation } from "@/server/location";
import { listAddresses } from "@/server/services/addresses";
import { getCart, getCartItemCount } from "@/server/services/cart";
import { unreadCount } from "@/server/services/notifications";
import { listUserRoles } from "@/server/services/roles";
import { listShopsWhereStaff } from "@/server/services/shop-staff";
import { getWalletByUserId } from "@/server/services/wallet";
import { getDealerForUser } from "@/server/dealers/service";
import { getRule } from "@/server/services/settings";
import { shopInviteTarget } from "@/server/services/referral-links";
import { getReconsentState } from "@/server/services/policy-versions";
import { LoginSheetProvider } from "@/components/onboarding-v2/login-sheet";
import { isGuestCartOn, onboardingV2Enabled } from "@/server/onboarding-v2/customer";
import { getEnv } from "@/lib/env";
import { isMobileAppUserAgent } from "@/lib/mobile-app";
import { emailSignInMode } from "@/server/auth-email";
import { headers } from "next/headers";
import { DualAuthBanner } from "@/components/dual-verify/dual-auth-banner";
import { DualAuthFetchGuard } from "@/components/dual-verify/fetch-guard";
import { dualAuthInForce, missingFactorsForBanner } from "@/server/dual-auth/policy";
import { shareMeta, siteOrigin } from "@/lib/seo";
import "./globals.css";

const metadata: Metadata = {
  title: {
    default: "GoKesari — Everything for Everyone, Everywhere",
    template: "%s · GoKesari",
  },
  description:
    "Shop online from local stores near you on GoKesari: groceries, snacks, sweets, puja items and daily needs, for home delivery or pickup.",
  // Added to the iPhone home screen, the site opens full-screen like an app
  // (with src/app/manifest.ts); the status bar stays light, above the page.
  applicationName: "GoKesari",
  appleWebApp: { capable: true, title: "GoKesari", statusBarStyle: "default" },
  // Next emits the standard mobile-web-app-capable tag; iOS before 16.4 reads only Apple's own.
  other: { "apple-mobile-web-app-capable": "yes" },
};

/** The base for every page's canonical address (docs/seo-2026-12), read per request: one build may serve either site. */
export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(siteOrigin()),
    ...metadata,
    ...shareMeta({ title: "GoKesari — Local shops, groceries & daily needs near you", description: String(metadata.description) }),
  };
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  // iPhone notch and home bar: lets env(safe-area-inset-*) report real values; the bottom bars and
  // headers pad themselves with it (docs/ux-mobile-2026-11).
  viewportFit: "cover",
  themeColor: "#f97316",
};

export default async function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  // Header state is resolved server-side so the cart count and balance are
  // always authoritative rather than optimistic client state.
  //
  // Every read starts at once. Each is a round trip to the database, and this
  // layout wraps every page: one after another they cost a round trip each on
  // every visit (several hundred ms on mobile with a far database).
  const user = await getCurrentUser();
  const homeDiscoveryRule = getRule("homeDiscovery").catch(() => ({ enabled: true }));
  // docs/ux-audit-2026-11 (A8): drafts out of the footer.
  const uxFlagsRead = uxAuditFlags();
  const signedIn = user
    ? Promise.all([
        // The cart total for the phones' floating cart bar is read only when
        // there is a cart — chained behind the count, beside the other reads.
        getCartItemCount(user.id)
          .catch(() => 0)
          .then(async (count) => ({
            count,
            totalPaise:
              count > 0 && (await homeDiscoveryRule).enabled
                ? await getCart(user.id)
                    .then((c) => c.grandTotalPaise)
                    .catch(() => null)
                : null,
          })),
        // No wallet row yet is a balance of zero; a failed read hides the pill
        // rather than showing a wrong ₹0.
        getWalletByUserId(user.id)
          .then((w) => w?.balancePaise ?? 0)
          .catch(() => null),
        unreadCount(user.id).catch(() => 0),
        // GS-003: roles the user can switch between.
        listUserRoles(user.id).catch(() => [user.role]),
        // Offered in the header's "Deliver to" chooser.
        listAddresses(user.id).catch(() => []),
        // Module 1: shops this user may edit product photos for as staff.
        listShopsWhereStaff(user.id).catch(() => []),
        // Owner, 15-Dec-2026: one referral item, "Invite friends" (rule customerReferrals) — no "My referral code".
        // Owner, 15-Dec-2026 (later): dealers, franchisees and super franchisees also get "Invite shop" (their dealer code).
        Promise.all([getRule("customerReferrals"), shopInviteTarget(user.id).catch(() => null)])
          .then(([friends, shopInvite]) => [
            ...(friends.enabled ? [{ href: "/refer", key: "invite" as const }] : []),
            ...(shopInvite ? [{ href: "/refer/shop", key: "inviteShop" as const }] : []),
          ])
          .catch(() => []),
        // Owner, 09-Dec-2026: a franchisee (or one whose request is waiting) sees "My franchise", not "Become a franchisee".
        getDealerForUser(user.id)
          .then((d) => d !== null && (["PENDING", "APPROVED", "SUSPENDED"] as string[]).includes(d.status))
          .catch(() => false),
      ])
    : null;
  const [signedInState, location, lang, homeDiscovery, barcodeScan, guestCartEnabled, priceComparison, reconsent, onboardingV2, dualAuth] = await Promise.all([
    signedIn,
    // The same location every page filters by (cookie, else the default address).
    getCustomerLocation(user?.id).catch(() => null),
    getBoardLang(),
    // docs/homepage-uiux-2026-10: phones' bottom navigation and floating cart bar (rule homeDiscovery).
    homeDiscoveryRule,
    // docs/search-brand-barcode-favourites-2026-11: the barcode scan button in the header search.
    isFeatureEnabled("brand_barcode_favourites_enabled").catch(() => false),
    // docs/guest-cart-2026-11: guests fill a browser cart (sign-in at Place order); signed-in users
    // need it only to move a guest cart left in this browser into their account cart.
    // docs/onboarding-v2-2026-11: onboarding_v2 implies the guest cart.
    isGuestCartOn(),
    // docs/price-comparison-off-2026-11: the phones' Compare tab only while the flag is on.
    isFeatureEnabled("local_price_comparison_enabled").catch(() => false),
    // docs/policy-reconsent-2026-11: a new policy version this user has not accepted (flag policy_reconsent_enabled).
    // One flag read (cached) when off; a failed read never blocks the site.
    user ? getReconsentState(user.id).catch(() => null) : null,
    // docs/onboarding-v2-2026-11: the checkout login sheet (flag onboarding_v2).
    onboardingV2Enabled(),
    // docs/dual-auth-2026-11: the missing-factor banner and the two-code dialog (flag dual_auth, in force).
    user
      ? dualAuthInForce()
          .then(async (on) => ({ on, missing: on ? await missingFactorsForBanner(user.id) : [] }))
          .catch(() => ({ on: false, missing: [] as ("MOBILE" | "EMAIL")[] }))
      : { on: false, missing: [] as ("MOBILE" | "EMAIL")[] },
  ]);
  const env = getEnv();
  const inMobileApp = onboardingV2 ? isMobileAppUserAgent((await headers()).get("user-agent")) : false;
  const loginSheetConfig = {
    signedIn: Boolean(user),
    googleEnabled: Boolean(env.AUTH_GOOGLE_ID && env.AUTH_GOOGLE_SECRET),
    // The e-mailed link is hidden in the app (as on /signin); there the e-mailed code verifies the e-mail.
    magicLinkEnabled: emailSignInMode(env) !== "disabled" && !inMobileApp,
    // docs/dual-auth-2026-11: the code and the link both offered; the SMS step on a new device inside the sheet.
    dualAuth: await dualAuthInForce().catch(() => false),
  };
  const [cart, balancePaise, unread, roles, addresses, staffShops, referralLinks, hasFranchise] = signedInState ?? [
    { count: 0, totalPaise: null },
    null,
    0,
    [],
    [],
    [],
    [],
    false,
  ];
  const cartCount = cart.count;
  const cartTotalPaise = cart.totalPaise;
  const uxFlags = await uxFlagsRead;

  return (
    <html lang="en">
      <body className="min-h-screen bg-cream-50">
        <GuestCartProvider enabled={guestCartEnabled && !user}>
        <LoginSheetProvider enabled={onboardingV2} config={loginSheetConfig}>
        {/* docs/app-install-2026-10: holds Chrome's install event until the install prompt mounts. */}
        <script dangerouslySetInnerHTML={{ __html: INSTALL_EVENT_CATCHER }} />
        <OfflineBanner lang={lang} />
        {/* useSearchParams needs a boundary; it renders nothing until a link is tapped. */}
        <Suspense fallback={null}>
          <NavigationFeedback lang={lang} />
          <RememberReturnTo />
        </Suspense>
        <SiteHeader
          lang={lang}
          user={user}
          roles={roles}
          cartCount={cartCount}
          balancePaise={balancePaise}
          unreadCount={unread}
          locationLabel={location ? shortLocationLabel(location) : null}
          savedAddresses={addresses.map((a) => ({
            id: a.id,
            label: `${a.label ? `${a.label} — ` : ""}${a.pincode}`,
          }))}
          helpsShops={staffShops.length > 0}
          referralLinks={referralLinks}
          barcodeScan={barcodeScan}
          franchiseEntry={Boolean(user) && onboardingV2}
          hasFranchise={hasFranchise}
        />
        <DualAuthBanner missing={dualAuth.missing} />
        {dualAuth.on ? <DualAuthFetchGuard /> : null}
        <main className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 sm:py-8">
          {children}
        </main>
        <SiteFooter lang={lang} hideDrafts={uxFlags.hideInternalLabels} />
        {/* docs/app-install-2026-10: "Get the app" on every visit until installed. */}
        <AppInstallPrompt
          lang={lang}
          signedIn={Boolean(user)}
          stores={{
            android: parseStoreLink(process.env.MOBILE_APP_ANDROID_URL, "android"),
            ios: parseStoreLink(process.env.MOBILE_APP_IOS_URL, "ios"),
          }}
          shoppingNav={homeDiscovery.enabled}
          cartBar={cartCount > 0 && Boolean(user)}
        />
        {/* docs/silent-update-2026-11: new versions install and switch silently; no "Reload" prompt. */}
        <AppAutoUpdate userKey={user?.id ?? null} />
        {homeDiscovery.enabled ? <MobileShopNav lang={lang} signedIn={Boolean(user)} cartCount={cartCount} cartTotalPaise={cartTotalPaise} priceComparison={priceComparison} cartTab={uxFlags.cartInBottomNav} /> : null}
        {guestCartEnabled && user ? <GuestCartMerge /> : null}
        {reconsent?.needsReconsent ? <PolicyReconsentGate lang={lang} pending={reconsent.pending} /> : null}
        </LoginSheetProvider>
        </GuestCartProvider>
      </body>
    </html>
  );
}
