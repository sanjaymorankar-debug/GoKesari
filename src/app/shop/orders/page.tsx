import { redirect } from "next/navigation";

import { ListTabs, Pager, paginate } from "@/components/board/list-tabs";
import { ShopOrderManager } from "@/components/shop-order-manager";
import { ShopWalletBanner } from "@/components/shop-wallet-banner";
import { EmptyState, PageHeader } from "@/components/ui";
import { L, tr, UI } from "@/lib/board/i18n";
import { SHOP_MENUS } from "@/lib/board/menus";
import { pickTab, SHOP_ORDER_TABS, type ShopOrderTab } from "@/lib/board/status-groups";
import { activeShop } from "@/server/active-shop";
import { getCurrentUser } from "@/server/authz/guards";
import { getBoardLang } from "@/server/board-lang";
import { getDeliveryOrdersForOrders, getRiderSearchStatus } from "@/server/services/delivery-assignment";
import { listShopProducts } from "@/server/services/catalogue";
import { listOrdersForShop, searchShopOrdersByNumber } from "@/server/services/orders";
import { listShopsForOwner } from "@/server/services/shops";
import { proofPhotosForOrders, signaturesForOrders } from "@/server/services/delivery-proofs";
import { invoiceKindsForOrders, orderInvoiceLabel } from "@/server/services/invoices";
import { getRule } from "@/server/services/settings";
import { deliveryFeeReturnStates } from "@/server/services/delivery-fee-return";
import { getShopWalletStatus } from "@/server/services/shop-wallet";
import { getShopFulfilmentViews, listDeliveryStaff, plannerOptions } from "@/server/services/fulfilment-options";
import { getPickupQrsForOrders, PICKUP_QR_ORDER_STATUSES } from "@/server/services/pickup-qr";
import { getShopOrderPartners } from "@/server/services/society-partner-access";
import { ShopOrderRequests } from "@/components/flows-v3/shop-order-requests";
import { OldOpenOrders } from "@/components/old-open-orders";
import { flowOn } from "@/server/flows/wave2-rules";
import { ShopOrderBoard } from "@/components/shop-order-board";
import { EmptyIllustration } from "@/components/empty-illustrations";
import {
  BOARD_STAGES,
  boardStageOf,
  countByStage,
  defaultStage,
  matchesOrderQuery,
  normaliseOrderQuery,
  type BoardStage,
} from "@/lib/board/order-board";
import { isFoodBusinessShopType } from "@/lib/shop-types";
import { isFeatureEnabledForShop } from "@/server/services/feature-flags";
import type { PartnerTrackingView } from "@/server/delivery/tracking";
import type { CustomerContact } from "@/server/services/shop-order-board";
import { courierViewsForOrders, customerAreaOf, customerContacts } from "@/server/services/shop-order-board";

export const metadata = { title: "Shop Orders" };
export const dynamic = "force-dynamic";

/**
 * Shop owner's order queue — advance status and, once ready, find a
 * delivery partner (delivery-system Part 58, Slice C).
 */
const PAGE_SIZE = 5;

const T = {
  title: L("Orders", "ऑर्डर", "ऑर्डर"),
  description: L("{shop} — manage and fulfil incoming orders.", "{shop} — आने वाले ऑर्डर संभालें और पूरे करें।", "{shop} — येणाऱ्या ऑर्डर सांभाळा आणि पूर्ण करा."),
  noOrders: L("No orders yet.", "अभी कोई ऑर्डर नहीं।", "अजून ऑर्डर नाहीत."),
  nothingHere: L("Nothing here right now.", "अभी यहाँ कुछ नहीं है।", "सध्या इथे काही नाही."),
  noOrdersText: L(
    "New orders appear here and on your board the moment a customer places them.",
    "ग्राहक के ऑर्डर करते ही नए ऑर्डर यहाँ और आपके बोर्ड पर दिखेंगे।",
    "ग्राहकाने ऑर्डर देताच नवीन ऑर्डर इथे आणि तुमच्या बोर्डवर दिसतील.",
  ),
  moveText: L("Orders move to the next tab as you work on them.", "काम आगे बढ़ने पर ऑर्डर अगले टैब में चले जाते हैं।", "काम पुढे सरकताच ऑर्डर पुढील टॅबमध्ये जातात."),
} as const;

/** docs/shop-order-board-2026-12 (flag shop_order_board_enabled): the stage tabs and their empty states. */
const B = {
  tabs: {
    new: L("New", "नए", "नवीन"),
    preparing: L("Preparing", "तैयार हो रहे", "तयार होत आहेत"),
    ready: L("Ready", "तैयार", "तयार"),
    out: L("Out for delivery", "डिलीवरी के लिए निकले", "डिलिव्हरीसाठी निघाल्या"),
    scheduled: L("Scheduled", "शेड्यूल्ड", "नियोजित"),
    completed: L("Completed", "पूरे हुए", "पूर्ण"),
  } satisfies Record<BoardStage, ReturnType<typeof L>>,
  empty: {
    new: L("No new orders right now.", "अभी कोई नया ऑर्डर नहीं है।", "सध्या नवीन ऑर्डर नाही."),
    preparing: L("No orders are currently being prepared!", "अभी कोई ऑर्डर तैयार नहीं हो रहा है!", "सध्या कोणतीही ऑर्डर तयार होत नाही!"),
    ready: L("No orders are ready right now.", "अभी कोई ऑर्डर तैयार नहीं है।", "सध्या कोणतीही ऑर्डर तयार नाही."),
    out: L("No orders are out for delivery.", "डिलीवरी के लिए कोई ऑर्डर नहीं निकला है।", "डिलिव्हरीसाठी कोणतीही ऑर्डर निघालेली नाही."),
    scheduled: L("No scheduled orders.", "कोई शेड्यूल्ड ऑर्डर नहीं।", "नियोजित ऑर्डर नाहीत."),
    completed: L("No completed orders yet.", "अभी तक कोई पूरा ऑर्डर नहीं।", "अजून पूर्ण झालेली ऑर्डर नाही."),
  } satisfies Record<BoardStage, ReturnType<typeof L>>,
  search: L("Enter order no. to find it", "ऑर्डर नंबर डालकर खोजें", "ऑर्डर क्रमांक टाकून शोधा"),
  find: L("Find", "खोजें", "शोधा"),
  clear: L("Clear", "हटाएँ", "काढा"),
  noMatch: L("No order matches “{q}”.", "“{q}” से कोई ऑर्डर नहीं मिला।", "“{q}” शी जुळणारी ऑर्डर नाही."),
  results: L("Orders matching “{q}”", "“{q}” से मिलते ऑर्डर", "“{q}” शी जुळणाऱ्या ऑर्डर"),
};
const BOARD_PAGE_SIZE = 10;
const TAB_KEYS = ["new", "packing", "ready", "out", "done", "all"] as const satisfies readonly ShopOrderTab[];

export default async function ShopOrdersPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; page?: string; stage?: string; q?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");

  const shops = await listShopsForOwner(user.id);
  if (shops.length === 0) redirect("/shop");
  const shop = await activeShop(shops);

  const [latestOrders, onlineProducts, wallet, lang, query, boardOn] = await Promise.all([
    listOrdersForShop(shop.id, { limit: 100 }),
    listShopProducts(shop.id, { onlineOnly: true }),
    getShopWalletStatus(shop.id),
    getBoardLang(),
    searchParams,
    isFeatureEnabledForShop("shop_order_board_enabled", shop),
  ]);

  // Owner 25-Dec-2026 (reprint any order): an order-number search looks through the shop's whole history, so an
  // order older than the latest 100 can still be found, opened and printed again.
  const searched = normaliseOrderQuery(query.q);
  const older = searched ? await searchShopOrdersByNumber(shop.id, searched) : [];
  const loaded = new Set(latestOrders.map((o) => o.id));
  const allOrders = [...latestOrders, ...older.filter((o) => !loaded.has(o.id))];

  // Tabs = the board's Orders submenus (same status groups as its badges), plus Done and All.
  const inGroup = (tab: ShopOrderTab, status: string) =>
    tab === "all"
      ? true
      : tab === "done"
        ? !Object.values(SHOP_ORDER_TABS).some((g) => (g as readonly string[]).includes(status))
        : (SHOP_ORDER_TABS[tab] as readonly string[]).includes(status);
  const countOf = (tab: ShopOrderTab) => latestOrders.filter((o) => inGroup(tab, o.status)).length;
  // No tab chosen: the first one with work waiting, else everything.
  const firstBusy = (["new", "packing", "ready", "out"] as const).find((t) => countOf(t) > 0) ?? "all";
  const tab = pickTab<ShopOrderTab>(query.status, TAB_KEYS, firstBusy);
  // docs/shop-order-board-2026-12 (flag shop_order_board_enabled): stage tabs + order search instead.
  const now = new Date();
  const stageCounts = countByStage(latestOrders, now);
  const orderQuery = normaliseOrderQuery(query.q);
  const stage = pickTab<BoardStage>(query.stage, BOARD_STAGES, defaultStage(stageCounts));
  const boardRows = orderQuery
    ? allOrders.filter((o) => boardStageOf(o, now) && matchesOrderQuery(o.orderNumber, orderQuery))
    : allOrders.filter((o) => boardStageOf(o, now) === stage);
  const page = boardOn
    ? paginate(boardRows, query.page, BOARD_PAGE_SIZE)
    : paginate(allOrders.filter((o) => inGroup(tab, o.status)), query.page, PAGE_SIZE);
  const orders = page.rows;
  const menuLabels = Object.fromEntries((SHOP_MENUS.find((m) => m.key === "orders")?.items ?? []).map((i) => [i.key, tr(i.label, lang)]));
  const tabs = TAB_KEYS.map((key) => ({
    key,
    label: key === "done" ? tr(UI.done, lang) : key === "all" ? tr(UI.all, lang) : (menuLabels[key] ?? key),
    href: `/shop/orders?status=${key}`,
    count: key === "all" || key === "done" ? undefined : countOf(key),
    urgent: key === "new",
  }));
  const deliveryOrders = await getDeliveryOrdersForOrders(orders.map((o) => o.id));
  // Gig worker flow (feature 8): the partner's identity only as the server lets the shop see it.
  const partners = await getShopOrderPartners(orders.map((o) => o.id));
  // NEW-007: invoice and delivery-photo links on delivered orders.
  const delivered = orders.filter((o) => o.status === "DELIVERED").map((o) => o.id);
  // QA D-121: invoiceKinds names the link by the document issued (a shop outside GST issues a bill of supply).
  // docs/delivery-groups-2026-12: the "return delivery fee" button on the shop's own deliveries.
  const feeReturns = await deliveryFeeReturnStates(orders.filter((o) => o.status === "DELIVERED").map((o) => ({ id: o.id, status: o.status })));
  const [proofPhotos, invoicingRule, invoiceKinds, signatures] = await Promise.all([
    proofPhotosForOrders(delivered),
    getRule("invoicing"),
    invoiceKindsForOrders(delivered),
    signaturesForOrders(delivered), // Module 4: the customer's signature at the door
  ]);
  // Only READY orders of a delivering shop are waiting for a rider.
  const searchByOrder = new Map(
    shop.deliveryAvailable
      ? await Promise.all(
          orders.filter((o) => o.status === "READY").map(async (o) => [o.id, await getRiderSearchStatus(o.id)] as const),
        )
      : [],
  );
  // Fulfilment options (docs/four-features-2026-10): plans, slots and the shop's own delivery people.
  const [plans, planner, deliveryStaff] = await Promise.all([
    getShopFulfilmentViews(orders.map((o) => o.id)),
    plannerOptions(),
    listDeliveryStaff(shop.id, { activeOnly: true }),
  ]);
  const fulfilment =
    planner.enabled || plans.size > 0
      ? { enabled: planner.enabled, days: planner.days, staff: deliveryStaff.map((s) => ({ id: s.id, name: s.name, phoneE164: s.phoneE164 })), refundDeliveryFeeOnPickup: planner.refundDeliveryFeeOnPickup }
      : null;
  // batch-2026-10 WS-B (rule pickupQr): signed pickup QR for packed orders waiting for a rider.
  const pickupQrs = shop.deliveryAvailable
    ? await getPickupQrsForOrders(
        orders.filter((o) => (PICKUP_QR_ORDER_STATUSES as readonly string[]).includes(o.status)).map((o) => o.id),
      )
    : new Map<string, { svg: string; expiresAt: string }>();
  // docs/flows-v3/wave2.md (flag flow_f3): "Packed & ready" straight from Accepted.
  const packFromAccepted = await flowOn("flow_f3");
  // Candidates a shop can offer as a substitute (server re-checks price/stock).
  const substitutes = onlineProducts
    .filter((sp) => sp.onlinePricePaise != null)
    .map((sp) => ({ shopProductId: sp.id, label: `${sp.product.name} (${sp.product.unit})` }));

  const rows = orders.map((o) => ({
    id: o.id,
    orderNumber: o.orderNumber,
    status: o.status,
    totalPaise: o.totalPaise,
    createdAt: o.createdAt.toISOString(),
    orderType: o.orderType,
    paymentMethod: o.paymentMethod,
    cashCollected: o.codCollectedAt != null,
    acceptByAt: o.acceptByAt ? o.acceptByAt.toISOString() : null,
    invoiceUrl: o.status === "DELIVERED" && invoicingRule.enabled ? `/api/orders/${o.id}/invoice` : null,
    invoiceLabel: orderInvoiceLabel(invoiceKinds.get(o.id)),
    proofPhotoUrl: proofPhotos.get(o.id)?.url ?? null,
    signatureUrl: signatures.get(o.id)?.url ?? null,
    signatureAt: signatures.get(o.id)?.takenAt.toISOString() ?? null,
    scheduledSlot:
      o.scheduledSlotStart && o.scheduledSlotEnd
        ? { start: o.scheduledSlotStart.toISOString(), end: o.scheduledSlotEnd.toISOString() }
        : null,
    // Explicit fields only — never pass the customer's delivery OTP to the shop.
    items: o.items.map((i) => ({
      id: i.id,
      productNameSnapshot: i.productNameSnapshot,
      unitSnapshot: i.unitSnapshot,
      quantityMilli: i.quantityMilli,
      unitPricePaise: i.unitPricePaise,
      lineTotalPaise: i.lineTotalPaise,
      fulfilmentStatus: i.fulfilmentStatus,
      substituteNameSnapshot: i.substituteNameSnapshot,
      substituteUnitSnapshot: i.substituteUnitSnapshot,
      substituteQuantityMilli: i.substituteQuantityMilli,
      substituteLineTotalPaise: i.substituteLineTotalPaise,
    })),
    fulfilmentPlan: plans.get(o.id) ?? null,
    hasAddress: o.deliveryAddressSnapshot != null,
    addressPending: o.addressPendingSince != null,
    notes: o.notes,
    completedAt: o.completedAt ? o.completedAt.toISOString() : null,
    packFromAccepted: packFromAccepted,
    deliveryPartner: partners.has(o.id) ? { label: partners.get(o.id)!.label, partner: partners.get(o.id)!.partner } : null,
    deliveryFeePaise: o.deliveryFeePaise,
    subtotalPaise: o.subtotalPaise,
    deliveryFeeReturn: feeReturns.has(o.id) ? { feePaise: feeReturns.get(o.id)!.feePaise, returnedPaise: feeReturns.get(o.id)!.returnedPaise, canReturn: feeReturns.get(o.id)!.reason === "OK" } : null,
    deliveryStatus: deliveryOrders.get(o.id)?.status ?? null,
    pickupCode: deliveryOrders.get(o.id)?.pickupCode ?? null,
    pickupQr: pickupQrs.has(o.id) ? { svg: pickupQrs.get(o.id)!.svg, expiresAt: pickupQrs.get(o.id)!.expiresAt } : null,
    // Owner 25-Dec-2026: every order can be printed (and printed again), whatever its status.
    packingSlipUrl: `/shop/orders/${o.id}/packing-slip`,
    riderSearch: searchByOrder.has(o.id)
      ? {
          state: searchByOrder.get(o.id)!.state,
          message: searchByOrder.get(o.id)!.message,
          attempts: searchByOrder.get(o.id)!.attempts,
          maxAttempts: searchByOrder.get(o.id)!.maxAttempts,
          canRetry: searchByOrder.get(o.id)!.canRetry,
        }
      : null,
  }));
  // Board cards: the customer as on the packing slip (first name + area) and any courier booking.
  const [contacts, couriers] = boardOn
    ? await Promise.all([customerContacts(orders.map((o) => o.userId)), courierViewsForOrders(orders.map((o) => o.id))])
    : ([new Map<string, CustomerContact>(), new Map<string, PartnerTrackingView>()] as const);
  const boardCards = orders.map((o, i) => ({
    ...rows[i],
    customerFirstName: contacts.get(o.userId)?.firstName ?? "Customer",
    // Owner 02-Dec-2026: the shop may call the customer, while the order is still open.
    customerPhone: ["new", "preparing", "ready", "out", "scheduled"].includes(boardStageOf(o, now) ?? "") ? (contacts.get(o.userId)?.phone ?? null) : null,
    customerArea: customerAreaOf(o.deliveryAddressSnapshot),
    deliveryInstructions: o.deliveryAddressSnapshot?.deliveryInstructions ?? null,
    courier: couriers.get(o.id) ?? null,
  }));

  if (boardOn) {
    const qText = typeof query.q === "string" ? query.q.trim().slice(0, 40) : "";
    const stageTabs = BOARD_STAGES.map((key) => ({
      key,
      label: tr(B.tabs[key], lang),
      href: `/shop/orders?stage=${key}`,
      count: key === "completed" ? undefined : stageCounts[key],
      urgent: key === "new",
    }));
    return (
      <>
        <PageHeader title={tr(T.title, lang)} description={tr(T.description, lang).replace("{shop}", shop.name)} />
        <ShopWalletBanner {...wallet} lang={lang} />
        <ShopOrderRequests shopId={shop.id} />
        <OldOpenOrders shopId={shop.id} lang={lang} />
        <form method="get" action="/shop/orders" role="search" className="mb-3 flex gap-2" data-testid="board-search">
          <input
            type="search"
            name="q"
            defaultValue={qText}
            inputMode="search"
            placeholder={tr(B.search, lang)}
            aria-label={tr(B.search, lang)}
            className="h-11 min-w-0 flex-1 rounded-xl border border-[var(--gk-line)] bg-white px-4 text-base"
          />
          <button type="submit" className="h-11 rounded-xl bg-kesari-700 px-4 text-sm font-bold text-white">
            {tr(B.find, lang)}
          </button>
          {qText ? (
            <a href={`/shop/orders?stage=${stage}`} className="grid h-11 place-items-center rounded-xl border border-[var(--gk-line)] bg-white px-4 text-sm font-bold text-ink-900">
              {tr(B.clear, lang)}
            </a>
          ) : null}
        </form>
        {orderQuery ? (
          <p className="mb-3 text-sm font-semibold text-ink-700">{tr(B.results, lang).replace("{q}", qText)}</p>
        ) : (
          <ListTabs tabs={stageTabs} active={stage} label={tr(UI.orders, lang)} />
        )}
        {orders.length === 0 ? (
          <EmptyState
            testId="board-empty"
            illustration={<EmptyIllustration name={orderQuery ? "search" : "orders"} />}
            title={orderQuery ? tr(B.noMatch, lang).replace("{q}", qText) : tr(B.empty[stage], lang)}
            description={orderQuery ? undefined : tr(T.moveText, lang)}
          />
        ) : (
          <ShopOrderBoard
            orders={boardCards}
            deliveryAvailable={shop.deliveryAvailable}
            substitutes={substitutes}
            fulfilment={fulfilment}
            isFood={isFoodBusinessShopType(shop.shopType)}
            lang={lang}
          />
        )}
        <Pager
          lang={lang}
          page={page.page}
          pageCount={page.pageCount}
          hrefFor={(n) => (orderQuery ? `/shop/orders?q=${encodeURIComponent(qText)}&page=${n}` : `/shop/orders?stage=${stage}&page=${n}`)}
        />
      </>
    );
  }

  return (
    <>
      <PageHeader title={tr(T.title, lang)} description={tr(T.description, lang).replace("{shop}", shop.name)} />
      {/* Shop wallet: below the minimum the shop cannot accept new orders (the server refuses too). */}
      <ShopWalletBanner {...wallet} lang={lang} />

      {/* docs/flows-v3/wave2.md: cancel requests (flow_f16) and uncollected pickups (flow_f19); nothing while off. */}
      <ShopOrderRequests shopId={shop.id} />
        <OldOpenOrders shopId={shop.id} lang={lang} />
      <ListTabs tabs={tabs} active={tab} label={tr(UI.orders, lang)} />

      {orders.length === 0 ? (
        <EmptyState
          title={allOrders.length === 0 ? tr(T.noOrders, lang) : tr(T.nothingHere, lang)}
          description={allOrders.length === 0 ? tr(T.noOrdersText, lang) : tr(T.moveText, lang)}
        />
      ) : (
        <ShopOrderManager
          deliveryAvailable={shop.deliveryAvailable}
          substitutes={substitutes}
          fulfilment={fulfilment}
          lang={lang}
          orders={rows}
        />
      )}
      <Pager lang={lang} page={page.page} pageCount={page.pageCount} hrefFor={(n) => `/shop/orders?status=${tab}&page=${n}`} />
    </>
  );
}
