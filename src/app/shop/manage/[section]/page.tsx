import { SectionTabs } from "@/components/board/section-tabs";
import { getBoardLang } from "@/server/board-lang";
import { uxAuditFlags } from "@/server/ux-audit/flags";
import { RegistrationCard } from "@/components/seller/registration-status";
import { ownerRegistrationStatus } from "@/server/services/shop-registration-subscription";
import { headers } from "next/headers";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import { BankAccountPrompt } from "@/components/bank-account-prompt";
import { LegalDocumentsBanner } from "@/components/legal-documents-banner";
import { MembershipRenewalCard } from "@/components/membership-renewal-card";
import { RegistrationPanel } from "@/components/registration-panel";
import { referralSharingOn } from "@/server/services/referral-links";
import { ShopReferralCard } from "@/components/shop-referrals/shop-referral-card";
import { ShopCategoriesEditor } from "@/components/shop-categories-editor";
import { ShopDescriptionForm } from "@/components/shop-description-form";
import { shopTypeLabel } from "@/lib/shop-types";
import { ShopCustomerContactForm } from "@/components/shop-customer-contact-form";
import { ShopDashboardView } from "@/components/shop-dashboard";
import { GstRegistrationType } from "@/components/billing/gst-registration-type";
import { ShopGstPanForm } from "@/components/shop-gst-pan-form";
import { ShopGstRegistrations } from "@/components/shop-gst-registrations";
import { ShopLocationSettingsForm } from "@/components/shop-location-settings-form";
import { ShopLogoUpload } from "@/components/delta/shop-logo-upload";
import { SHOP_LOGO_FLAG } from "@/lib/delta/shop-logo";
import { ShopProductManager } from "@/components/shop-product-manager";
import { ShopSettingsForm } from "@/components/shop-settings-form";
import { ShopStatusPanel, type ShopOpenState } from "@/components/shop-status-panel";
import { PrepSheetTable, ShopSubscribers } from "@/components/shop-subscribers";
import { ShopPlansManager } from "@/components/shop-plans-manager";
import { ShopWalletBanner } from "@/components/shop-wallet-banner";
import { DeliveryStatusBadge, SubscriptionDeliveryList } from "@/components/subscription-delivery-list";
import { UnsavedChangesProvider } from "@/components/unsaved-changes-guard";
import {
  Alert,
  Badge,
  Card,
  ClassificationBadge,
  EmptyState,
  Money,
  PageHeader,
  StatusBadge,
} from "@/components/ui";
import { addDays, todayIn } from "@/lib/dates";
import { getEnv } from "@/lib/env";
import { formatQuantity } from "@/lib/money";
import {
  ONBOARDING_STAGE_LABELS,
  ONBOARDING_STAGE_TONES,
  ownerNextAction,
  SHOP_ONBOARDING_STAGES,
  type ShopOnboardingStage,
} from "@/lib/shop-onboarding";
import { activeShop } from "@/server/active-shop";
import { getCurrentUser } from "@/server/authz/guards";
import { isFeatureEnabledForShop } from "@/server/services/feature-flags";
import { listShopGstRegistrations } from "@/server/services/shop-gst-registrations";
import { getShopRegistration } from "@/server/tax/registration";
import { shopBankPrompt } from "@/server/services/bank-accounts";
import { listShopProducts, suggestProductsForShop } from "@/server/services/catalogue";
import { getShopDashboard } from "@/server/services/dashboards";
import { listSubscribersForShop } from "@/server/services/newspaper-subscriptions";
import { listShopPlans, planPrepSheet } from "@/server/services/subscription-plans";
import { getMaskedPan } from "@/server/services/gst-pan-verification";
import { getShopLegalStatus } from "@/server/services/legal-documents";
import { listOrdersForShop } from "@/server/services/orders";
import { getReferralCodeById } from "@/server/services/referrals";
import { registrationFeeDue } from "@/server/services/registration-fee-payment";
import { getRule } from "@/server/services/settings";
import { shopAcceptanceRule } from "@/server/flows/wave2-rules";
import { missedAcceptances30d } from "@/server/services/shop-acceptance";
import { getShopCategories } from "@/server/services/shop-categories";
import { checkMembershipRenewalPayment, membershipRenewalView, renewalPeriodKey, shopMembershipStatus } from "@/server/services/shop-membership-renewal";
import { getShopOnboarding } from "@/server/services/shop-onboarding";
import { listPaymentsForShop } from "@/server/services/shop-payments";
import { shopReferralSummary } from "@/server/services/shop-referrals";
import { originFromHeaders } from "@/server/dealers/http";
import { getActiveSuspension } from "@/server/services/shop-suspension";
import { getShopWalletStatus } from "@/server/services/shop-wallet";
import { ShopGalleryManager } from "@/components/shop-gallery-manager";
import { listGalleryPhotos } from "@/server/services/shop-gallery";
import { listShopsForOwner } from "@/server/services/shops";
import { listSubscriptionDeliveries } from "@/server/services/subscription-schedule";
import { listSubscriptionOrdersForShop } from "@/server/services/subscriptions";

export const dynamic = "force-dynamic";

/**
 * The parts of the old one-page shop dashboard, each on its own page and
 * reached from the board (Tile Board: no page longer than one screen of
 * menus; each page loads only its own data). Same forms, same data, same
 * owner-only scope as before.
 */
const SECTIONS = {
  today: "Today's work",
  products: "Products — on/off and stock",
  location: "Delivery area and location",
  hours: "Open or close the shop, hours and contact",
  "gst-pan": "GST and PAN",
  // Owner 17-Dec-2026: one field, the shop category (the old "type" is kept internally); plus the description.
  "shop-types": "Shop category and description",
  registration: "Registration and fee",
  gallery: "Shop photos",
  // docs/newspaper-subscriptions-2026-11: everyone subscribed to this shop (newspapers, milk, bread).
  subscribers: "Subscribers",
  // docs/subscription-plans-2026-11: make any product a plan — daily meals, milk, newspapers.
  "subscription-plans": "Subscription plans",
} as const;

type SectionKey = keyof typeof SECTIONS;

export async function generateMetadata({ params }: { params: Promise<{ section: string }> }) {
  const { section } = await params;
  return { title: SECTIONS[section as SectionKey] ?? "My Shop" };
}

export default async function ShopManagePage({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ shop?: string; intent?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  const { section } = await params;
  if (!(section in SECTIONS)) notFound();
  const key = section as SectionKey;

  const shops = await listShopsForOwner(user.id);
  if (shops.length === 0) redirect("/shop");
  // A link may name one of the owner's shops (?shop=, e.g. "Add new product" from an Excel upload); anything else is ignored.
  const query = await searchParams;
  const shop = await activeShop(shops, query.shop);
  const header = (
    <PageHeader
      title={SECTIONS[key]}
      description={shop.name}
      action={
        shop.status === "APPROVED" ? (
          <Link href={`/shops/${shop.slug}`} className="inline-flex min-h-11 items-center text-sm font-medium text-kesari-700 hover:underline">
            View public page →
          </Link>
        ) : undefined
      }
    />
  );

  switch (key) {
    case "today": {
      const today = todayIn(getEnv().APP_TIMEZONE);
      const trading = shop.status === "APPROVED" || shop.status === "SUSPENDED";
      const [suspension, onboardingMap, dashboard, directOrders, subscriptionOrders, acceptanceRule, missedAcceptances, wallet, legalStatus, bankPrompt, upcomingDeliveries] =
        await Promise.all([
          shop.status === "SUSPENDED" ? getActiveSuspension(shop.id) : Promise.resolve(null),
          shop.status === "PENDING_APPROVAL" ? getShopOnboarding([shop.id]) : Promise.resolve(null),
          trading ? getShopDashboard(shop.id, user.id) : Promise.resolve(null),
          listOrdersForShop(shop.id, { source: "DIRECT", limit: 10 }),
          listSubscriptionOrdersForShop(shop.id, today),
          shopAcceptanceRule(), // docs/flows-v3/wave2.md (flag flow_f19)
          missedAcceptances30d(shop.id),
          getShopWalletStatus(shop.id),
          getShopLegalStatus(shop.id),
          shopBankPrompt(shop.id),
          listSubscriptionDeliveries({ shopId: shop.id, from: addDays(today, 1), until: addDays(today, 8) }),
        ]);
      const onboarding = onboardingMap?.get(shop.id);
      const nextStep = onboarding ? ownerNextAction(onboarding) : null;
      return (
        <>
          {header}
          <ShopWalletBanner {...wallet} />
          <LegalDocumentsBanner status={legalStatus} />
          {bankPrompt ? <BankAccountPrompt status={bankPrompt} href="/shop/bank-account" purpose="payouts" /> : null}

          <div className="mb-6 flex flex-wrap gap-2">
            {onboarding ? (
              <Badge tone={ONBOARDING_STAGE_TONES[onboarding.stage]}>{ONBOARDING_STAGE_LABELS[onboarding.stage]}</Badge>
            ) : (
              <StatusBadge status={shop.status} />
            )}
            <ClassificationBadge value={shop.classification} />
            <Badge>{shopTypeLabel(shop.shopType)}</Badge>
          </div>

          {shop.status === "PENDING_APPROVAL" ? (
            <div className="mb-6" data-testid="onboarding-stage">
              <Alert
                tone={onboarding?.stage === "VERIFIED" ? "success" : "warning"}
                title={registrationFeeDue(shop) > 0 ? "Payment pending" : onboarding ? `Awaiting approval — ${ONBOARDING_STAGE_LABELS[onboarding.stage].toLowerCase()}` : "Awaiting approval"}
              >
                <OnboardingSteps current={onboarding?.stage ?? "KYC_PENDING"} liveOnPayment={onboarding?.liveOnPayment ?? false} />
                {nextStep ? (
                  <span className="mt-2 block">
                    <span className="font-medium">Next: </span>
                    {nextStep.text}{" "}
                    <Link href={nextStep.href} className="font-medium underline">
                      {nextStep.linkLabel}
                    </Link>
                  </span>
                ) : null}
                <span className="mt-2 block">
                  {onboarding?.liveOnPayment
                    ? "You can add products now — customers see them as soon as your shop is live."
                    : "You can add products now — they go live as soon as the shop is approved."}
                </span>
              </Alert>
            </div>
          ) : null}

          {shop.status === "SUSPENDED" ? (
            <div className="mb-6" data-testid="suspension-notice">
              <Alert tone="danger" title="Your shop is suspended">
                <span className="block">
                  {suspension
                    ? `Since ${suspension.effectiveAt.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: "Asia/Kolkata" })}. Reason: ${suspension.reason}`
                    : "Please contact support for details."}
                </span>
                {suspension ? <span className="mt-1 block">What to do: {suspension.expectedAction}</span> : null}
                <span className="mt-1 block">
                  New orders are switched off. Orders already on the road should still be completed; any order our team is
                  reviewing will be resolved for you.
                </span>
              </Alert>
            </div>
          ) : null}

          {shop.status === "REJECTED" ? (
            <div className="mb-6">
              <Alert tone="danger" title="Registration rejected">
                {shop.rejectionReason ?? "Please contact support for details."}
                <span className="mt-2 block">
                  <Link href="/shop/register" className="font-medium underline">
                    Correct the details and resubmit
                  </Link>{" "}
                  — this updates the same registration; it does not create a new one.
                </span>
              </Alert>
            </div>
          ) : null}

          {acceptanceRule.enabled && shop.status === "APPROVED" ? (
            <p className="mb-4 text-sm text-ink-700" data-testid="missed-acceptances">
              New orders must be accepted within {acceptanceRule.acceptMinutes} min or they are cancelled automatically.{" "}
              {missedAcceptances > 0 ? (
                <strong className="text-red-700">{missedAcceptances} missed in the last 30 days.</strong>
              ) : (
                "None missed in the last 30 days."
              )}
            </p>
          ) : null}

          <SectionTabs
            label="Today"
            labels={[
              ...(dashboard ? ["Overview"] : []),
              `Subscriptions today (${subscriptionOrders.length})`,
              ...(upcomingDeliveries.length > 0 ? ["Coming days"] : []),
              `Recent orders (${directOrders.length})`,
            ]}
          >
            {dashboard ? <ShopDashboardView data={dashboard} /> : null}

            {/* Subscription orders are separated from normal orders per §40. */}
            <section className="mb-8" id="subscription-deliveries">
              <h2 className="mb-3 flex items-baseline justify-between gap-2 text-lg font-semibold text-ink-900">
                Today&apos;s subscription deliveries ({subscriptionOrders.length})
                <Link href="/shop/manage/subscribers" className="text-sm font-medium text-kesari-700 hover:underline">
                  All subscribers →
                </Link>
              </h2>
              {subscriptionOrders.length === 0 ? (
                <EmptyState title="No subscription deliveries scheduled for today." />
              ) : (
                <Card className="divide-y divide-cream-200">
                  {subscriptionOrders.map((row) => (
                    <div key={row.subscriptionOrder.id} className="flex flex-wrap items-center justify-between gap-2 p-4">
                      <div>
                        <p className="font-medium text-ink-900">
                          {row.productName} · {formatQuantity(row.subscriptionOrder.quantityMilli, row.unit)}
                        </p>
                        <p className="text-sm text-ink-600">
                          {row.orderNumber ?? "—"} · subscription {row.subscriptionId.slice(0, 8)}
                        </p>
                      </div>
                      <div className="flex items-center gap-2">
                        <DeliveryStatusBadge status={row.subscriptionOrder.status} />
                        <Money paise={row.subscriptionOrder.totalPaise} />
                      </div>
                    </div>
                  ))}
                </Card>
              )}
            </section>

            {/* SM-004: what the coming days hold, each delivery with its own status. */}
            {upcomingDeliveries.length > 0 ? (
              <section className="mb-8">
                <SubscriptionDeliveryList
                  title={`Upcoming subscription deliveries (${upcomingDeliveries.filter((d) => d.delivery.status === "SCHEDULED").length} scheduled)`}
                  description="The next seven days. Skipped days are shown so you can plan stock."
                  showCustomer
                  rows={upcomingDeliveries.map((d) => ({
                    id: d.delivery.id,
                    deliveryDate: d.delivery.deliveryDate,
                    status: d.delivery.status,
                    quantityMilli: d.delivery.quantityMilli,
                    reason: d.delivery.reason,
                    orderNumber: d.orderNumber,
                    customerName: d.customerName,
                    productName: `${d.productName}${d.delivery.quantityMilli ? ` · ${formatQuantity(d.delivery.quantityMilli, d.unit)}` : ""}`,
                  }))}
                />
              </section>
            ) : null}

            <section className="mb-8">
              <h2 className="mb-3 flex items-baseline justify-between gap-2 text-lg font-semibold text-ink-900">
                Recent orders ({directOrders.length})
                <Link href="/shop/orders?status=all" className="text-sm font-medium text-kesari-700 hover:underline">
                  All orders →
                </Link>
              </h2>
              {directOrders.length === 0 ? (
                <EmptyState title="No orders yet." />
              ) : (
                <Card className="divide-y divide-cream-200">
                  {directOrders.map((order) => (
                    <div key={order.id} className="p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <StatusBadge status={order.status} />
                          <span className="text-sm text-ink-600">{order.orderNumber}</span>
                        </div>
                        <Money paise={order.totalPaise} className="font-semibold" />
                      </div>
                      <ul className="mt-2 text-sm text-ink-700">
                        {order.items.map((item) => (
                          <li key={item.id}>
                            {item.productNameSnapshot} · {formatQuantity(item.quantityMilli, item.unitSnapshot)}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </Card>
              )}
            </section>
          </SectionTabs>
        </>
      );
    }

    case "subscription-plans": {
      const [plans, listings] = await Promise.all([listShopPlans(shop.id), listShopProducts(shop.id)]);
      return (
        <>
          {header}
          <p className="mb-4 text-sm text-ink-600">
            Offer any of your products on subscription — daily breakfast, lunch or dinner, morning milk, a newspaper,
            flowers, water. Customers near you find your plans on your shop page and under Subscription plans; you get a
            notice for every new subscriber, and the{" "}
            <Link href="/shop/manage/subscribers" className="font-medium text-kesari-700 hover:underline">
              Subscribers
            </Link>{" "}
            page shows what to prepare each day.
          </p>
          <ShopPlansManager
            shopId={shop.id}
            plans={plans}
            listings={listings.map((l) => ({
              shopProductId: l.id,
              name: l.product.name,
              unit: l.product.unit,
              onlinePricePaise: l.onlinePricePaise,
            }))}
          />
        </>
      );
    }

    case "subscribers": {
      const [subscribers, prepSheet] = await Promise.all([listSubscribersForShop(shop.id), planPrepSheet(shop.id)]);
      return (
        <>
          {header}
          <p className="mb-4 text-sm text-ink-600">
            Everyone with a running subscription to {shop.name}. You get a notice the moment someone subscribes; each
            delivery day&apos;s orders appear under{" "}
            <Link href="/shop/manage/today" className="font-medium text-kesari-700 hover:underline">
              Today&apos;s work
            </Link>
            .
          </p>
          <div className="mb-6">
            <PrepSheetTable sheet={prepSheet} />
          </div>
          <ShopSubscribers subscribers={subscribers} />
          <p className="mt-6 text-sm">
            <Link href="/shop/manage/subscription-plans" className="font-medium text-kesari-700 hover:underline">
              Your subscription plans →
            </Link>
          </p>
        </>
      );
    }

    case "products": {
      // docs/ux-audit-2026-11: one products screen (rule uxAudit2026.oneProductsScreen).
      if ((await uxAuditFlags()).oneProductsScreen) redirect(`/shop/my-products${shops.length > 1 ? `?shop=${shop.id}` : ""}`);
      const [products, suggestions] = await Promise.all([listShopProducts(shop.id), suggestProductsForShop(shop.id)]);
      const alreadyListed = new Set(products.map((p) => p.productId));
      const availableToAdd = suggestions.filter((p) => !alreadyListed.has(p.id));
      return (
        <>
          {header}
          <div id="products">
            <ShopProductManager
              shopId={shop.id}
              products={products.map((p) => ({
                id: p.id,
                productName: p.product.name,
                categoryName: p.category.name,
                unit: p.product.unit,
                // The photo customers see, as the storefront picks it.
                imageUrl: p.imageUrl ?? p.product.imageUrl,
                onlinePricePaise: p.onlinePricePaise,
                offlinePricePaise: p.offlinePricePaise,
                onlineSaleEnabled: p.onlineSaleEnabled,
                offlineSaleEnabled: p.offlineSaleEnabled,
                onlineStock: p.onlineStock,
                kind: p.product.kind,
                trackInventory: p.trackInventory,
                isActive: p.isActive,
                isAvailable: p.isAvailable,
                paused: p.categoryCarried === false,
              }))}
              suggestions={availableToAdd.map((p) => ({
                id: p.id,
                name: p.name,
                unit: p.unit,
                categoryName: p.category.name,
                department: p.category.department,
              }))}
            />
          </div>
        </>
      );
    }

    case "gallery": {
      const photos = await listGalleryPhotos(shop.id);
      return (
        <>
          {header}
          <ShopGalleryManager shopId={shop.id} photos={photos.map((p) => ({ id: p.id, url: p.url, caption: p.caption }))} />
        </>
      );
    }

    case "location":
      return (
        <>
          {header}
          <div id="location">
            <ShopLocationSettingsForm
              settings={{
                shopId: shop.id,
                latitude: shop.latitude,
                longitude: shop.longitude,
                locationVerified: shop.locationVerified,
                pickupLatitude: shop.pickupLatitude,
                pickupLongitude: shop.pickupLongitude,
                serviceRadiusKm: shop.serviceRadiusKm,
                deliveryPincodes: shop.deliveryPincodes,
                minOrderPaise: shop.minOrderPaise,
                preparationTimeMinutes: shop.preparationTimeMinutes,
                ordersPaused: shop.ordersPaused,
                pickupInstructions: shop.pickupInstructions,
              }}
            />
          </div>
        </>
      );

    case "hours": {
      // D-69: open / close for now, membership, close permanently.
      const membership = await shopMembershipStatus(shop);
      const day = (d: Date | null) =>
        d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: getEnv().APP_TIMEZONE }) : null;
      const state: ShopOpenState =
        shop.status === "INACTIVE"
          ? "CLOSED"
          : shop.status === "SUSPENDED"
            ? "SUSPENDED"
            : shop.status === "APPROVED"
              ? shop.ordersPaused
                ? "PAUSED"
                : membership.state === "LAPSED"
                  ? "LAPSED"
                  : "OPEN"
              : "PENDING";
      return (
        <>
          {header}
          <div className="mb-8">
            <ShopStatusPanel
              view={{
                shopId: shop.id,
                shopName: shop.name,
                state,
                closedOn: day(shop.closedAt),
                membership: { state: membership.state, validUntil: day(membership.validUntil), offlineFrom: day(membership.offlineFrom), enforced: membership.enforced },
              }}
            />
          </div>
          <div className="mb-8">
            <ShopSettingsForm shopId={shop.id} initialHours={shop.openingHours} initialDeliveryHours={shop.deliveryHours} lang={await getBoardLang()} />
          </div>
          <div className="mb-8">
            <ShopCustomerContactForm
              shopId={shop.id}
              initial={{ contactPhone: shop.contactPhone, whatsappNumber: shop.whatsappNumber }}
              registeredPhoneShown={(await getRule("shopContact")).customerVisible !== "SHOP_CONTACT"}
            />
          </div>
          {/* docs/delta CF-011 (D-144): logo upload, only while the flag is on for this shop. */}
          {(await isFeatureEnabledForShop(SHOP_LOGO_FLAG, shop)) ? (
            <div className="mb-8">
              <ShopLogoUpload shopId={shop.id} initialLogoUrl={shop.logoUrl} />
            </div>
          ) : null}
        </>
      );
    }

    case "gst-pan": {
      // Billing v2 (docs/billing §3.1): Enrolment ID / PAN-only declaration.
      const registration = (await isFeatureEnabledForShop("billing_v2", shop)) ? await getShopRegistration(shop.id) : null;
      const gstRegistrations = await listShopGstRegistrations(shop.id);
      return (
        <>
          {header}
          <div className="mb-8">
            <ShopGstPanForm
              settings={{
                shopId: shop.id,
                gstStatus: shop.gstStatus,
                gstin: shop.gstin,
                panStatus: shop.panStatus,
                panMasked: getMaskedPan(shop),
                udyamNumber: shop.udyamNumber,
                shopActNumber: shop.shopActNumber,
              }}
            />
          </div>
          {registration ? (
            <div className="mb-8">
              <GstRegistrationType shopId={shop.id} initial={registration} />
            </div>
          ) : null}
          <div className="mb-8">
            <ShopGstRegistrations shopId={shop.id} initial={gstRegistrations} mode="owner" />
          </div>
          <Card className="flex flex-wrap items-center justify-between gap-2 p-4 text-sm" data-testid="verification-link">
            <span>
              <span className="font-medium text-ink-900">Shop verification</span>
              <span className="block text-ink-600">PAN, GST, Udyam, FSSAI and Shop Act — checked with the government records.</span>
            </span>
            <Link href="/shop/verification" className="font-medium text-kesari-700 underline">
              Open verification →
            </Link>
          </Card>
        </>
      );
    }

    case "shop-types": {
      const list = await getShopCategories(shop.id);
      return (
        <>
          {header}
          {list.some((c) => c.slug === "puja-samagri") ? (
            <Card className="mb-4 flex flex-wrap items-center justify-between gap-2 p-4 text-sm" data-testid="puja-catalogue-link">
              <span className="text-ink-700">You sell Puja Samagri. Take the puja product catalogue into your shop.</span>
              <Link href={`/shop/puja${shops.length > 1 ? `?shop=${shop.id}` : ""}`} className="font-medium text-kesari-700 underline">
                Open Puja Samagri catalogue →
              </Link>
            </Card>
          ) : null}
          <UnsavedChangesProvider>
            <div className="space-y-4">
              <ShopCategoriesEditor
                shopId={shop.id}
                shopName={shop.name}
                mainCategory={list.find((c) => c.shopTypeKey === shop.shopType)?.name ?? null}
                current={list.map((c) => ({ id: c.id, name: c.name, status: c.status }))}
              />
              <ShopDescriptionForm shopId={shop.id} initial={shop.description} />
            </div>
          </UnsavedChangesProvider>
        </>
      );
    }

    case "registration": {
      // docs/shop-membership-renewal-2026-11: back from the gateway with ?intent= — ask how the renewal went.
      if (typeof query.intent === "string") await checkMembershipRenewalPayment(shop.id, query.intent, user.id).catch(() => undefined);
      const renewal = await membershipRenewalView(shop, user.id);
      const dayOf = (d: Date | null) =>
        d ? d.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: getEnv().APP_TIMEZONE }) : null;
      const attempt = renewal.latestAttempt;
      const currentAttempt = attempt && attempt.periodKey === renewalPeriodKey(shop.membershipValidUntil) ? attempt : null;
      const [payments, referral, shopReferral, referralRule] = await Promise.all([
        listPaymentsForShop(shop.id),
        shop.referralCodeId ? getReferralCodeById(shop.referralCodeId) : null,
        shopReferralSummary(shop.id),
        getRule("shopReferrals"),
      ]);
      const origin = originFromHeaders(await headers());
      const rupees = (paise: number) => `₹${(paise / 100).toLocaleString("en-IN", { maximumFractionDigits: 2 })}`;
      const registrationView = await ownerRegistrationStatus(shop); // 0205
      return (
        <>
          {header}
          <RegistrationCard view={registrationView} />
          <div className="mb-8">
            <MembershipRenewalCard
              view={{
                shopId: shop.id,
                state: renewal.status.state,
                enforced: renewal.status.enforced,
                validUntil: dayOf(renewal.status.validUntil),
                offlineFrom: dayOf(renewal.status.offlineFrom),
                periodMonths: renewal.periodMonths,
                quote: renewal.quote,
                canRenew: renewal.refusal === null,
                refusalText: renewal.refusalText,
                checkoutEnabled: renewal.checkoutEnabled,
                attempt:
                  currentAttempt && (currentAttempt.status === "FAILED" || currentAttempt.status === "EXPIRED")
                    ? "FAILED"
                    : currentAttempt?.live && typeof query.intent === "string"
                      ? "CHECKING"
                      : null,
                history: renewal.history.map((h) => ({
                  id: h.id,
                  kind: h.kind,
                  from: dayOf(h.periodStart)!,
                  to: dayOf(h.periodEnd)!,
                  feePaise: h.feePaise,
                  paidOn: dayOf(h.paidAt),
                  reference: h.paymentReference,
                  method: h.method,
                  voided: h.voidedAt ? `${dayOf(h.voidedAt)}${h.voidReason ? ` (${h.voidReason})` : ""}` : null,
                })),
              }}
            />
          </div>
          <div id="registration">
            <RegistrationPanel
              details={{
                registrationNumber: shop.registrationNumber,
                registrationDate: shop.registrationDate,
                shopName: shop.name,
                ownerName: shop.ownerName,
                phone: shop.phone,
                email: shop.email,
                address: [shop.addressLine1, shop.area, shop.city, shop.pincode].filter(Boolean).join(", "),
                shopType: shop.shopType,
                classification: shop.classification,
                status: shop.status,
                feeDue: registrationFeeDue(shop) > 0,
                referralCode: referral?.code ?? null,
                registrationFeePaise: shop.registrationFeePaise,
                amountPaidPaise: shop.amountPaidPaise,
                feePaymentStatus: shop.feePaymentStatus,
              }}
              payments={payments.map((p) => ({
                id: p.id,
                reference: p.reference,
                paymentType: p.paymentType,
                amountPaise: p.amountPaise,
                method: p.method,
                transactionId: p.transactionId,
                paidAt: p.paidAt.toISOString(),
                note: p.note,
                receiptUrl: p.receiptUrl,
              }))}
            />
          </div>
          {shopReferral.enabled && shopReferral.code ? (
            <ShopReferralCard
              code={shopReferral.code}
              link={`${origin}/r/${shopReferral.code}`}
              offer={{
                referred: referralRule.referredMode === "DISCOUNT" ? `${referralRule.referredDiscountBp / 100}% off their registration fee` : `${rupees(referralRule.referredCreditPaise)} welcome credit`,
                referrer:
                  referralRule.referrerMode === "WALLET_CREDIT" ? `${rupees(referralRule.referrerCreditPaise)} promotional credit in your shop wallet` : `${referralRule.referrerExtensionMonths} month(s) more membership`,
              }}
              summary={shopReferral}
              shareAs={(await referralSharingOn()) ? { who: shop.name, origin } : null}
            />
          ) : null}
        </>
      );
    }
  }
}

/**
 * SM-002: the three onboarding steps, the current one highlighted, earlier ones ticked. A wizard shop
 * (P2-D5) is already registered, and goes live on payment instead of waiting for an approval.
 */
function OnboardingSteps({ current, liveOnPayment }: { current: ShopOnboardingStage; liveOnPayment: boolean }) {
  const at = liveOnPayment ? 1 : SHOP_ONBOARDING_STAGES.indexOf(current);
  const steps = liveOnPayment
    ? ["Shop registered", "Registration fee paid", "Shop live"]
    : ["Documents verified (KYC)", "Registration fee paid", "Approved by GoKesari"];
  return (
    <ol className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-sm">
      {steps.map((label, i) => (
        <li key={label} className={i === at ? "font-semibold" : "text-ink-600"}>
          {i < at ? "✓ " : `${i + 1}. `}
          {label}
        </li>
      ))}
    </ol>
  );
}
