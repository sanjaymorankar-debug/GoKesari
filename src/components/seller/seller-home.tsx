import Link from "next/link";
import clsx from "clsx";
import type { ReactNode } from "react";

import { Icon, type IconName } from "@/components/board/icons";
import { NewOrdersCard } from "@/components/board/new-orders-card";
import { CountBadge, TONE_CHIP } from "@/components/board/tiles";
import { formatRupees } from "@/lib/board/format";
import { SalesWeek } from "@/components/seller/sales-week";
import { tr, type Lang, type Text } from "@/lib/board/i18n";
import type { CountKey, Counts } from "@/lib/board/menus";
import { SELLER_TEXT, type ResolvedSellerGroup } from "@/lib/seller/nav";
import { addProductPath } from "@/lib/shop-setup-links";
import type { ShopFacts } from "@/server/services/board-counts";
import type { MarketplaceKpis } from "@/server/services/analytics";
import type { NewOrderCard, SalesDay } from "@/server/services/shop-today";

/** Something about the shop's account the owner must act on (suspension, wallet, documents…). */
export interface ShopAlert {
  key: string;
  tone: "warning" | "danger";
  icon: IconName;
  title: string;
  detail?: string | null;
  action: string;
  href: string;
}

interface Props {
  lang: Lang;
  shop: { slug: string; status: string };
  /** Most serious first. */
  alerts: ShopAlert[];
  counts: Counts;
  facts: ShopFacts;
  /** The newest orders waiting for Accept / Reject. */
  newOrders: NewOrderCard[];
  /** The last 14 days' sales; null when the owner may not see reports or the read failed. */
  sales: SalesDay[] | null;
  /** The shop's last 30 days; null as above. */
  kpis: MarketplaceKpis | null;
  /** Legal documents: how many block orders now, how many fall due soon; null when the feature is off. */
  legal: { blocking: number; dueSoon: number } | null;
  groups: ResolvedSellerGroup[];
  /** Prompts about the shop's products, between the glance and the work list. */
  children?: ReactNode;
}

const pct = (value: number | null) => (value == null ? "—" : `${Math.round(value * 1000) / 10}%`);

/** Work that only shows while there is some: what it is, where it is done. */
const TASKS: readonly { count: CountKey; label: Text; href: string; icon: IconName; urgent?: boolean }[] = [
  { count: "shopOpenDisputes", label: SELLER_TEXT.openDisputes, href: "/shop/disputes?tab=open", icon: "scale", urgent: true },
  { count: "shopReturnRequests", label: SELLER_TEXT.returnRequests, href: "/shop/returns?tab=requests", icon: "undo-2", urgent: true },
  { count: "shopPriceRequests", label: SELLER_TEXT.priceRequests, href: "/shop/prices#price-requests", icon: "tag" },
  { count: "shopNeedsPrice", label: SELLER_TEXT.needsPrice, href: "/shop/my-products?status=NEEDS_PRICE", icon: "tag" },
  { count: "shopNeedsStock", label: SELLER_TEXT.needsStockTask, href: "/shop/my-products?status=NEEDS_STOCK", icon: "boxes" },
  { count: "shopLowStock", label: SELLER_TEXT.lowStockTask, href: "/shop/inventory#alerts", icon: "boxes" },
  { count: "shopPendingPhotos", label: SELLER_TEXT.photosPending, href: "/shop/photo-listing", icon: "images" },
];

/**
 * Seller Central home (`/shop`), the same on phones and wide screens
 * (docs/seller-dashboard-2026-12), in the order Amazon Seller Central uses: today at a glance, new
 * orders to accept, one list of what needs doing, the jobs done most, sales, account health, and
 * every other tool as a plain icon. A figure that could not be read is left out.
 */
export function SellerHome({ lang, shop, alerts, counts, facts, newOrders, sales, kpis, legal, groups, children }: Props) {
  const t = (key: keyof typeof SELLER_TEXT) => tr(SELLER_TEXT[key], lang);
  const today = sales?.at(-1);
  const newCount = Math.max(counts.shopNew ?? 0, newOrders.length);
  const toPack = (counts.shopPacking ?? 0) + (counts.shopReady ?? 0);
  const notOnSale = (counts.shopNeedsPrice ?? 0) + (counts.shopNeedsStock ?? 0);
  const tasks = TASKS.filter((x) => (counts[x.count] ?? 0) > 0);
  const quick: { href: string; icon: IconName; label: string }[] = [
    { href: addProductPath(), icon: "plus", label: t("addProduct") },
    { href: "/shop/my-products", icon: "tag", label: t("priceStock") },
    { href: "/shop/photo-listing", icon: "images", label: t("addPhotos") },
    { href: "/shop/offers", icon: "badge-percent", label: t("makeOffer") },
  ];

  return (
    <div className="flex flex-col gap-5 lg:gap-6" data-testid="seller-home">
      <section aria-labelledby="seller-glance">
        <div className="mb-2 flex items-center justify-between gap-3">
          <h1 id="seller-glance" className="text-xl font-bold tracking-tight text-ink-900 sm:text-2xl">
            {t("snapshot")}
          </h1>
          {shop.status === "APPROVED" ? (
            <Link href={`/shops/${shop.slug}`} className="inline-flex min-h-11 items-center gap-1.5 text-sm font-semibold text-kesari-800 hover:underline lg:hidden">
              <Icon name="store" size={16} />
              {t("visitStore")}
            </Link>
          ) : null}
        </div>
        <ul className="grid grid-cols-2 gap-2.5 lg:grid-cols-5 lg:gap-3" data-testid="seller-glance-cards">
          <Glance href="/shop/orders?status=new&stage=new" label={t("newOrders")} value={counts.shopNew == null ? null : String(newCount)} note={newCount ? t("acceptNow") : null} hot={newCount > 0} />
          <Glance href="/shop/orders?status=packing&stage=preparing" label={t("toPack")} value={counts.shopPacking == null ? null : String(toPack)} note={t("outForDelivery").replace("{n}", String(counts.shopOut ?? 0))} />
          {today ? (
            <Glance href="/shop/analytics" label={t("salesToday")} value={formatRupees(today.salesPaise) ?? "₹0"} note={tr(today.orders === 1 ? SELLER_TEXT.oneOrder : SELLER_TEXT.nOrders, lang).replace("{n}", String(today.orders))} />
          ) : null}
          <Glance
            href={`/shop/my-products${counts.shopNeedsPrice ? "?status=NEEDS_PRICE" : notOnSale ? "?status=NEEDS_STOCK" : ""}`}
            label={t("cannotSell")}
            value={counts.shopNeedsPrice == null && counts.shopNeedsStock == null ? null : String(notOnSale)}
            note={t(notOnSale ? "cannotSellNote" : "allOnSale")}
          />
          {facts.walletBalancePaise != null ? <Glance href="/shop/wallet" label={t("walletBalance")} value={formatRupees(facts.walletBalancePaise) ?? "₹0"} note={t("seeStatement")} /> : null}
        </ul>
      </section>

      {newCount > 0 ? <NewOrdersCard lang={lang} total={newCount} orders={newOrders} /> : null}

      {children}

      <div className="grid gap-5 lg:grid-cols-3 lg:gap-6">
        <div className="flex min-w-0 flex-col gap-5 lg:col-span-2 lg:gap-6">
          <Panel title={t("actionRequired")} icon="circle-alert" testId="seller-actions">
            {alerts.length + tasks.length > 0 ? (
              <ul className="-my-3 divide-y divide-slate-100" data-testid="seller-alerts">
                {alerts.map((a) => (
                  <Todo key={a.key} testId={`seller-alert-${a.key}`} href={a.href} icon={a.icon} tone={a.tone} title={a.title} detail={a.detail} action={a.action} />
                ))}
                {tasks.map((x) => (
                  <Todo
                    key={x.count}
                    testId={`seller-task-${x.count}`}
                    href={x.href}
                    icon={x.icon}
                    tone={x.urgent ? "danger" : "plain"}
                    title={tr(x.label, lang)}
                    count={counts[x.count]}
                    action={t(x.urgent || x.count === "shopPendingPhotos" ? "open" : "fix")}
                  />
                ))}
              </ul>
            ) : (
              <p className="flex items-center gap-2 text-sm text-leaf-700" data-testid="seller-all-clear">
                <Icon name="circle-check" size={20} />
                {t("allCaughtUp")}
              </p>
            )}
          </Panel>

          <section aria-labelledby="seller-quick" data-testid="seller-quick">
            <h2 id="seller-quick" className="mb-2 text-base font-bold text-ink-900">
              {t("quickActions")}
            </h2>
            <ul className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              {quick.map((q) => (
                <li key={q.href}>
                  <Link href={q.href} className="flex min-h-14 items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-semibold text-ink-900 shadow-sm hover:border-kesari-400">
                    <Icon name={q.icon} size={20} className="shrink-0 text-kesari-700" />
                    {q.label}
                  </Link>
                </li>
              ))}
            </ul>
          </section>

          {sales ? (
            <Panel title={t("sales7")} icon="chart-line" action={{ href: "/shop/analytics", label: t("fullAnalytics") }} testId="seller-sales">
              <SalesWeek lang={lang} days={sales} />
            </Panel>
          ) : null}
        </div>

        <div className="flex min-w-0 flex-col gap-5 lg:gap-6">
          <Panel title={t("accountHealth")} icon="shield-check" testId="seller-health">
            <ul className="-my-1 divide-y divide-slate-100">
              <Health href="/shop/verification" label={t("shopVerified")} ok={facts.shopVerified} lang={lang} />
              <Health href="/shop/bank-account" label={t("bankVerified")} ok={facts.bankVerified} lang={lang} />
              {legal ? <Health href="/shop/legal-documents" label={t("legalDocs")} ok={legal.blocking === 0 && legal.dueSoon === 0} lang={lang} /> : null}
            </ul>
          </Panel>

          {kpis ? (
            <Panel title={t("performance")} icon="chart-line" testId="seller-performance">
              <dl className="grid grid-cols-2 gap-4">
                <Metric label={t("ordersPlaced")} value={String(kpis.orders.placed)} />
                <Metric label={t("delivered")} value={String(kpis.orders.delivered)} />
                <Metric label={t("onTime")} value={pct(kpis.onTime.rate)} />
                <Metric label={t("cancelled")} value={pct(kpis.cancellationRate)} />
                <Metric label={t("fillRate")} value={pct(kpis.fillRate)} />
                <Metric label={t("repeatCustomers")} value={pct(kpis.customers.repeatRate)} />
              </dl>
            </Panel>
          ) : null}
        </div>
      </div>

      <section aria-labelledby="seller-tools" data-testid="seller-tools">
        <h2 id="seller-tools" className="mb-3 text-lg font-bold text-ink-900">
          {t("allTools")}
        </h2>
        <div className="grid gap-4 lg:grid-cols-2">
          {groups.map((g) => (
            <div key={g.key} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
              <h3 className="px-1 text-sm font-bold text-ink-700">{tr(g.label, lang)}</h3>
              <ul className="mt-1 grid grid-cols-3 gap-1 sm:grid-cols-4">
                {g.menus.map((m) => (
                  <li key={m.key}>
                    <Link
                      href={m.href}
                      className="relative flex h-full min-h-20 flex-col items-center gap-1.5 rounded-lg px-1 py-2 text-center text-sm font-medium leading-tight text-ink-900 hover:bg-kesari-50"
                      data-testid="seller-tool"
                      data-key={m.key}
                    >
                      <span className={clsx("grid h-11 w-11 shrink-0 place-items-center rounded-full", TONE_CHIP[m.tone])}>
                        <Icon name={m.icon ?? "store"} size={20} />
                      </span>
                      {tr(m.label, lang)}
                      <span className="absolute right-2 top-1">
                        <CountBadge value={m.count ? counts[m.count] : undefined} tone={m.urgent ? "alert" : "accent"} />
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** One figure of "today at a glance", linked to where it is worked on. */
function Glance({ href, label, value, note, hot = false }: { href: string; label: string; value: string | null; note?: string | null; hot?: boolean }) {
  return (
    <li className="last:odd:col-span-2 lg:last:odd:col-span-1">
      <Link
        href={href}
        className={clsx("flex h-full flex-col items-start rounded-xl border p-3 text-left shadow-sm", hot ? "border-kesari-700 bg-kesari-700 text-white" : "border-slate-200 bg-white text-ink-900 hover:border-kesari-400")}
      >
        <span className={clsx("text-sm font-medium", hot ? "text-white" : "text-ink-600")}>{label}</span>
        <span className="mt-0.5 text-2xl font-bold">{value ?? "—"}</span>
        {note ? <span className={clsx("text-xs", hot ? "font-semibold text-white underline" : "text-ink-600")}>{note}</span> : null}
      </Link>
    </li>
  );
}

function Todo({ href, icon, tone, title, detail, count, action, testId }: { href: string; icon: IconName; tone: "danger" | "warning" | "plain"; title: string; detail?: string | null; count?: number; action: string; testId: string }) {
  return (
    <li className="flex items-center gap-3 py-3" data-testid={testId}>
      <span className={clsx("grid h-9 w-9 shrink-0 place-items-center rounded-full", tone === "danger" ? "bg-red-700 text-white" : tone === "warning" ? "bg-amber-700 text-white" : "bg-slate-100 text-ink-700")}>
        <Icon name={icon} size={20} />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold text-ink-900">
          {title}
          {count != null ? ` (${count})` : ""}
        </span>
        {detail ? <span className="line-clamp-2 text-sm text-ink-600">{detail}</span> : null}
      </span>
      <Link
        href={href}
        aria-label={`${action}: ${title}`}
        className={clsx(
          "inline-flex min-h-11 shrink-0 items-center rounded-lg px-3.5 text-sm font-bold",
          tone === "plain" ? "border border-slate-300 bg-white text-kesari-800 hover:bg-slate-50" : "bg-kesari-700 text-white hover:bg-kesari-800",
        )}
      >
        {action}
      </Link>
    </li>
  );
}

function Panel({
  title,
  icon,
  action,
  testId,
  children,
}: {
  title: string;
  icon: IconName;
  action?: { href: string; label: string };
  testId: string;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-slate-200 bg-white shadow-sm" data-testid={testId}>
      <div className="flex items-center gap-2 border-b border-slate-100 px-4 py-3">
        <Icon name={icon} size={20} className="shrink-0 text-kesari-700" />
        <h2 className="min-w-0 flex-1 text-base font-bold text-ink-900">{title}</h2>
        {action ? (
          <Link href={action.href} className="inline-flex min-h-9 items-center gap-0.5 text-sm font-semibold text-kesari-800 hover:underline">
            {action.label}
            <Icon name="chevron-right" size={16} />
          </Link>
        ) : null}
      </div>
      <div className="p-4">{children}</div>
    </section>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="truncate text-sm text-ink-600">{label}</dt>
      <dd className="mt-0.5 truncate text-xl font-bold tabular-nums text-ink-900">{value}</dd>
    </div>
  );
}

function Health({ href, label, ok, lang }: { href: string; label: string; ok: boolean | undefined; lang: Lang }) {
  return (
    <li>
      <Link href={href} className="flex min-h-11 items-center gap-2.5 py-1.5 text-sm text-ink-700 hover:text-ink-900">
        <span className="min-w-0 flex-1 font-medium">{label}</span>
        {ok === undefined ? (
          <span className="text-ink-500">—</span>
        ) : ok ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-leaf-100 px-2 py-0.5 text-xs font-bold text-leaf-700">
            <Icon name="check" size={16} strokeWidth={3} />
            {tr(SELLER_TEXT.ok, lang)}
          </span>
        ) : (
          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs font-bold text-amber-800">
            <Icon name="triangle-alert" size={16} />
            {tr(SELLER_TEXT.needsAction, lang)}
          </span>
        )}
        <Icon name="chevron-right" size={16} className="shrink-0 text-ink-400" />
      </Link>
    </li>
  );
}
