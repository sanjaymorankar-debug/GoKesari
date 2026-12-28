import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";

import { PageHeader, Section } from "@/components/ui";
import { OrderFilters } from "@/components/order-filters";
import { OrderMonitoringTable } from "@/components/order-monitoring-table";
import { getCurrentUser } from "@/server/authz/guards";
import { can, PERMISSIONS } from "@/server/authz/permissions";
import {
  listOrdersForMonitoring,
  listShopOptions,
  orderStatusOptions,
} from "@/server/services/orders";
import { deliveryGpsForOrders, proofPhotosForOrders, signaturesForOrders } from "@/server/services/delivery-proofs";
import { invoiceKindsForOrders, orderInvoiceLabel } from "@/server/services/invoices";
import { getRule } from "@/server/services/settings";

export const metadata = { title: "Order Monitoring" };
export const dynamic = "force-dynamic";

/** QA D-141: orders a page at a time (one-screen rule on a phone); one extra row tells whether a next page exists. */
const PAGE_SIZE = 25;
const PAGE_LINK = "flex h-11 items-center rounded-xl border border-cream-200 bg-white px-4 text-sm font-bold text-ink-900 hover:bg-kesari-50";

export default async function OrdersMonitoringPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; shopId?: string; dateFrom?: string; dateTo?: string; page?: string }>;
}) {
  const user = await getCurrentUser();
  if (!user || !can(user.role, PERMISSIONS.ORDER_VIEW_ANY)) {
    redirect("/signin");
  }

  const params = await searchParams;
  const page = Math.max(1, Math.floor(Number(params.page) || 1));
  const [fetched, shops, invoicingRule] = await Promise.all([
    listOrdersForMonitoring({ status: params.status, shopId: params.shopId, dateFrom: params.dateFrom, dateTo: params.dateTo, offset: (page - 1) * PAGE_SIZE, limit: PAGE_SIZE + 1 }),
    listShopOptions(),
    getRule("invoicing"),
  ]);
  const hasNext = fetched.length > PAGE_SIZE;
  const rawOrders = fetched.slice(0, PAGE_SIZE);
  const pageHref = (n: number) => {
    const q = new URLSearchParams();
    for (const key of ["status", "shopId", "dateFrom", "dateTo"] as const) if (params[key]) q.set(key, params[key]!);
    if (n > 1) q.set("page", String(n));
    const query = q.toString();
    return `/admin/orders${query ? `?${query}` : ""}`;
  };
  // NEW-007: delivery photo and invoice links for delivered orders.
  const deliveredIds = rawOrders.filter((o) => o.status === "DELIVERED").map((o) => o.id);
  // QA D-121: the link names the document issued (a shop outside GST issues a bill of supply).
  // Module 4: the customer's signature, and (operations only) where the rider delivered or failed the drop.
  const gpsIds = rawOrders.filter((o) => o.status === "DELIVERED" || o.status === "FAILED").map((o) => o.id);
  const [proofPhotos, invoiceKinds, signatures, gps] = await Promise.all([
    proofPhotosForOrders(deliveredIds),
    invoiceKindsForOrders(deliveredIds),
    signaturesForOrders(deliveredIds),
    deliveryGpsForOrders(gpsIds),
  ]);
  const orders = rawOrders.map((o) => ({
    ...o,
    proofPhotoUrl: proofPhotos.get(o.id)?.url ?? null,
    proofPhotoAt: proofPhotos.get(o.id)?.takenAt.toISOString() ?? null,
    signatureUrl: signatures.get(o.id)?.url ?? null,
    signatureAt: signatures.get(o.id)?.takenAt.toISOString() ?? null,
    signerName: signatures.get(o.id)?.signerName ?? null,
    deliveryGps: gps.get(o.id) ?? null,
    invoiceUrl: o.status === "DELIVERED" && invoicingRule.enabled ? `/api/orders/${o.id}/invoice` : null,
    invoiceLabel: orderInvoiceLabel(invoiceKinds.get(o.id)),
  }));

  return (
    <div className="space-y-8 pb-10">
      <PageHeader title="Order Monitoring" description="Track and intervene on marketplace orders" />

      <Section title="Filters">
        <Suspense>
          <OrderFilters shopOptions={shops} statusOptions={orderStatusOptions()} />
        </Suspense>
      </Section>

      <Section title={`Orders (page ${page})`}>
        <OrderMonitoringTable
          orders={orders}
          canReassign={can(user.role, PERMISSIONS.DELIVERY_ORDER_MANAGE_ANY)}
        />
        {page > 1 || hasNext ? (
          <nav aria-label="Pages" className="mt-4 flex items-center justify-between gap-2" data-testid="pager">
            {page > 1 ? (
              <Link href={pageHref(page - 1)} rel="prev" className={PAGE_LINK}>
                ← Previous
              </Link>
            ) : (
              <span />
            )}
            <span className="text-sm font-semibold text-ink-700">Page {page}</span>
            {hasNext ? (
              <Link href={pageHref(page + 1)} rel="next" className={PAGE_LINK}>
                Next →
              </Link>
            ) : (
              <span />
            )}
          </nav>
        ) : null}
      </Section>
    </div>
  );
}
