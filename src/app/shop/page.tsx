import { redirect } from "next/navigation";

import { FirstProductsCard } from "@/components/ux-audit/first-products-card";
import { buyableItemCounts } from "@/server/ux-audit/visibility";
import { HiddenItemsPrompt } from "@/components/ux-audit/hidden-items-prompt";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { hiddenItemCounts } from "@/server/ux-audit/hidden-items";
import { HashRedirect } from "@/components/board/hash-redirect";
import { ShopBoard } from "@/components/board/shop-board";
import { RegisterOptions } from "@/components/seller/register-options";
import { SellerHome, type ShopAlert } from "@/components/seller/seller-home";
import { SetupChecklist } from "@/components/seller/setup-checklist";
import { L, tr, UI, type Lang } from "@/lib/board/i18n";
import { SHOP_MENUS, visibleMenus } from "@/lib/board/menus";
import { groupSellerMenus, SELLER_TEXT } from "@/lib/seller/nav";
import { ONBOARDING_STAGE_LABELS, ownerNextAction } from "@/lib/shop-onboarding";
import { activeShop } from "@/server/active-shop";
import { getCurrentUser } from "@/server/authz/guards";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import { loadShopBoard } from "@/server/board-data";
import { getBoardHeaderData } from "@/server/board-header-data";
import { getBoardLang } from "@/server/board-lang";
import { defaultWindow, getMarketplaceKpis } from "@/server/services/analytics";
import { shopBankPrompt } from "@/server/services/bank-accounts";
import { getShopLegalStatus, type ShopLegalStatus } from "@/server/services/legal-documents";
import { isReferralRequired } from "@/server/services/referral-settings";
import { getShopOnboarding, type ShopOnboarding } from "@/server/services/shop-onboarding";
import { getShopSetupChecklist } from "@/server/services/shop-setup-checklist";
import { getActiveSuspension } from "@/server/services/shop-suspension";
import { getShopWalletStatus } from "@/server/services/shop-wallet";
import { registrationFeeDue } from "@/server/services/registration-fee-payment";
import { RegistrationCard } from "@/components/seller/registration-status";
import { ownerRegistrationStatus } from "@/server/services/shop-registration-subscription";
import { listShopsForOwner } from "@/server/services/shops";
import { getShopToday, listNewOrdersForHome } from "@/server/services/shop-today";

export const metadata = { title: { absolute: "Seller Central · GoKesari" } };
export const dynamic = "force-dynamic";

/** Links into the old long dashboard (`/shop#products`) → the section's own page. */
const OLD_SECTIONS: Record<string, string> = {
  "excel-upload": "/shop/prices#excel-upload",
  location: "/shop/manage/location",
  products: "/shop/manage/products",
  registration: "/shop/manage/registration",
};

/**
 * Seller home (§40, §50). Touch screens keep the approved Tile Board — alerts,
 * "Do now" and all sixteen menus on one screen. Wide screens get the Seller
 * Central home: what needs doing first (account alerts), today's order
 * pipeline, the shop's numbers and account health, and every seller tool
 * grouped by job. Before a shop exists it is the start of
 * registration. The sections of the old long dashboard live on their own
 * pages under /shop/manage.
 */
/** Module 6: the welcome before a shop exists (English unchanged). */
const WELCOME = {
  title: L("Welcome to Seller Central", "सेलर सेंट्रल में आपका स्वागत है", "सेलर सेंट्रलमध्ये तुमचे स्वागत आहे"),
  text: L(
    "You haven't registered a shop yet. Register it in a few steps — once your shop is set up, your orders, products, payments and every other seller tool will be here.",
    "आपने अभी कोई दुकान रजिस्टर नहीं की है। कुछ आसान चरणों में रजिस्टर करें — दुकान तैयार होते ही आपके ऑर्डर, उत्पाद, भुगतान और सेलर के सभी टूल यहाँ होंगे।",
    "तुम्ही अजून दुकान नोंदवलेले नाही. काही सोप्या टप्प्यांत नोंदणी करा — दुकान तयार होताच तुमच्या ऑर्डर, उत्पादने, पेमेंट आणि विक्रेत्याची सर्व साधने इथे असतील.",
  ),
} as const;

export default async function ShopDashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");

  const shops = await listShopsForOwner(user.id);
  if (shops.length === 0) {
    const [referralRequired, welcomeLang] = await Promise.all([isReferralRequired("shop").catch(() => false), getBoardLang()]);
    return (
      <div data-testid="seller-welcome">
        <h1 className="text-2xl font-bold tracking-tight text-ink-900 sm:text-3xl">{tr(WELCOME.title, welcomeLang)}</h1>
        <p className="mt-1 max-w-2xl text-ink-600">{tr(WELCOME.text, welcomeLang)}</p>
        <div className="mt-6">
          <RegisterOptions sevenSteps={(await uxAuditFlags()).onboardingSevenSteps} referralRequired={referralRequired} signedIn lang={welcomeLang} />
        </div>
      </div>
    );
  }

  const shop = await activeShop(shops);
  const window = defaultWindow(30);
  const [lang, header, board, suspension, onboarding, wallet, legalStatus, bankPrompt, kpis, setup] = await Promise.all([
    getBoardLang(),
    getBoardHeaderData(user),
    loadShopBoard(shop.id, user),
    shop.status === "SUSPENDED" ? getActiveSuspension(shop.id) : Promise.resolve(null),
    shop.status === "PENDING_APPROVAL" ? getShopOnboarding([shop.id]).then((m) => m.get(shop.id)) : Promise.resolve(undefined),
    getShopWalletStatus(shop.id),
    getShopLegalStatus(shop.id),
    shopBankPrompt(shop.id),
    // The shop's last 30 days for the performance card; best-effort, and only for owners who may see reports.
    can(user.role, PERMISSIONS.REPORT_VIEW_SHOP) ? getMarketplaceKpis({ ...window, shopId: shop.id }).catch(() => null) : Promise.resolve(null),
    // Best-effort: the home page never fails because the checklist could not be read.
    getShopSetupChecklist(shop).catch(() => null),
  ]);

  const registration = shop.status === "REJECTED" || shop.status === "INACTIVE" ? null : await ownerRegistrationStatus(shop);
  // Phone home (docs/ux-mobile-2026-11): newest orders to accept, and today's sales for owners who may see reports. Best-effort.
  const [homeNewOrders, today] = await Promise.all([
    listNewOrdersForHome(shop.id, 2).catch(() => []),
    can(user.role, PERMISSIONS.REPORT_VIEW_SHOP) ? getShopToday(shop.id).catch(() => null) : Promise.resolve(null),
  ]);

  const alerts = shopAlerts(lang, {
    status: shop.status,
    feeDue: registrationFeeDue(shop) > 0,
    suspensionReason: suspension?.reason ?? null,
    rejectionReason: shop.rejectionReason,
    onboarding,
    wallet,
    legalStatus,
    bankPrompt,
  });
  // "Finish set-up" (onboarding Phase B, G20): one line on the touch-screen board, which must fit one
  // screen; the whole checklist on wide screens and on its own page.
  const boardAlerts: ShopAlert[] =
    setup && !setup.complete
      ? [
          ...alerts.filter((a) => a.tone === "danger"),
          {
            key: "setup",
            tone: "warning",
            icon: "clipboard-check",
            title: tr(UI.setupTitle, lang),
            detail: `${setup.done} / ${setup.total} ${tr(UI.setupDone, lang)}`,
            action: tr(UI.next, lang),
            href: "/shop/setup",
          },
          ...alerts.filter((a) => a.tone !== "danger"),
        ]
      : alerts;
  const docs = legalStatus.enabled ? legalStatus.documents : [];
  // "Share" and "Public page" link to /shops/<slug>, which serves approved shops only; without a slug they are hidden.
  const publicSlug = shop.status === "APPROVED" ? shop.slug : "";
  const ux = await uxAuditFlags();
  const hidden = ux.stockSwitch ? await hiddenItemCounts(shop.id).catch(() => null) : null;
  // docs/ux-audit-2026-11 (step 6): how far the shop is from being listed to customers.
  const buyable = ux.onboardingSevenSteps && shop.status === "APPROVED" ? ((await buyableItemCounts([shop.id]).catch(() => null))?.get(shop.id) ?? 0) : null;

  return (
    <>
      <HashRedirect map={OLD_SECTIONS} />
      {/* 0210: the Shop Registration card (status, dates, days left, amount due, Pay / Renew). */}
      <RegistrationCard view={registration} />
      {/* docs/ux-audit-2026-11 (B): items customers cannot see, and the one-tap fix (rule uxAudit2026.stockSwitch). */}
      {buyable != null ? <FirstProductsCard have={buyable} need={ux.minVisibleItems} /> : null}
      {hidden ? <HiddenItemsPrompt shopId={shop.id} stockZero={hidden.stockZero} needsPrice={hidden.needsPrice} canUndo={hidden.canUndo} /> : null}
      {/* Touch screens: the approved Tile Board, every menu on one screen. */}
      <div className="lg:hidden">
        <ShopBoard lang={lang} user={user} header={header} shop={{ name: shop.name, slug: publicSlug }} data={board} alerts={boardAlerts} newOrders={homeNewOrders} today={today} />
      </div>
      {/* Wide screens: the Seller Central home. */}
      <div className="hidden lg:block">
        {setup ? <SetupChecklist lang={lang} checklist={setup} shareHref={publicSlug ? `/shops/${publicSlug}` : null} /> : null}
        <SellerHome
          lang={lang}
          userName={user.name}
          shop={{ name: shop.name, slug: shop.slug, status: shop.status, feeDue: registrationFeeDue(shop) > 0 }}
          alerts={alerts}
          counts={board.counts}
          facts={board.facts}
          kpis={kpis}
          legal={legalStatus.enabled ? { blocking: docs.filter((d) => d.blocking).length, dueSoon: docs.filter((d) => !d.blocking && (d.deadline || d.expiringSoon)).length } : null}
          groups={groupSellerMenus(visibleMenus(SHOP_MENUS, user.role, { shopSlug: publicSlug, features: board.features }, "shop"))}
        />
      </div>
    </>
  );
}

/**
 * What the owner must act on, most serious first — the same conditions the
 * old dashboard's notices used, now on the first screen instead of below it.
 */
function shopAlerts(
  lang: Lang,
  s: {
    status: string;
    feeDue: boolean;
    suspensionReason: string | null;
    rejectionReason: string | null;
    onboarding: ShopOnboarding | undefined;
    wallet: Awaited<ReturnType<typeof getShopWalletStatus>>;
    legalStatus: ShopLegalStatus;
    bankPrompt: Awaited<ReturnType<typeof shopBankPrompt>>;
  },
): ShopAlert[] {
  const out: ShopAlert[] = [];
  const today = "/shop/manage/today";
  if (s.status === "SUSPENDED") {
    out.push({ key: "suspended", tone: "danger", icon: "lock", title: tr(UI.shopSuspended, lang), detail: s.suspensionReason, action: tr(UI.details, lang), href: today });
  }
  if (s.status === "REJECTED") {
    out.push({ key: "rejected", tone: "danger", icon: "circle-alert", title: tr(UI.registrationRejected, lang), detail: s.rejectionReason, action: tr(UI.fixNow, lang), href: "/shop/register" });
  }
  const docs = s.legalStatus.enabled ? s.legalStatus.documents : [];
  const blocking = docs.filter((d) => d.blocking);
  if (s.wallet.enabled && !s.wallet.canAcceptOrders) {
    out.push({ key: "wallet", tone: "danger", icon: "wallet", title: tr(UI.rechargeWallet, lang), action: tr(UI.recharge, lang), href: "/shop/wallet" });
  }
  if (blocking.length > 0) {
    out.push({ key: "legal", tone: "danger", icon: "file-check", title: tr(UI.legalDocsDue, lang), detail: blocking.map((d) => d.label).join(", "), action: tr(UI.upload, lang), href: "/shop/legal-documents" });
  }
  if (s.status === "PENDING_APPROVAL") {
    const next = s.onboarding ? ownerNextAction(s.onboarding) : null;
    out.push({
      key: "approval",
      tone: "warning",
      icon: "clock",
      title: s.feeDue ? tr(SELLER_TEXT.paymentDue, lang) : `${tr(UI.awaitingApproval, lang)}${s.onboarding ? ` — ${ONBOARDING_STAGE_LABELS[s.onboarding.stage].toLowerCase()}` : ""}`,
      detail: next?.text ?? null,
      action: next ? tr(UI.next, lang) : tr(UI.details, lang),
      href: next?.href ?? today,
    });
  }
  if (s.wallet.enabled && s.wallet.canAcceptOrders && s.wallet.lowBalance) {
    out.push({ key: "walletLow", tone: "warning", icon: "wallet", title: tr(UI.rechargeWallet, lang), action: tr(UI.recharge, lang), href: "/shop/wallet" });
  }
  const pending = docs.filter((d) => !d.blocking && (d.deadline || d.expiringSoon));
  if (blocking.length === 0 && pending.length > 0) {
    out.push({ key: "legalSoon", tone: "warning", icon: "file-check", title: tr(UI.legalDocsDue, lang), detail: pending.map((d) => d.label).join(", "), action: tr(UI.upload, lang), href: "/shop/legal-documents" });
  }
  if (s.bankPrompt && s.bankPrompt !== "VERIFIED") {
    // Owner, 05-Nov-2026 (D4): on every sign-in until verified — payouts wait for it.
    out.push({
      key: "bank",
      tone: s.bankPrompt === "PENDING" ? "warning" : "danger",
      icon: "landmark",
      title: tr(UI.bankNotSet, lang),
      detail: tr(s.bankPrompt === "PENDING" ? UI.bankPendingDetail : UI.bankNotSetDetail, lang),
      action: tr(UI.fixNow, lang),
      href: "/shop/bank-account",
    });
  }
  return out;
}
