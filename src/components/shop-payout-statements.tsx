import { Card, EmptyState, Money, Section, StatusBadge } from "@/components/ui";
import { addDays } from "@/lib/dates";
import { listStatementsForShop, statementOrders } from "@/server/payouts/statements";
import { listPlatformInvoices, listPlatformNotes } from "@/server/platform-invoices/service";
import { getRule } from "@/server/services/settings";

/**
 * /shop/finance → Statements (batch-2026-10 WS-E): the shop's payout
 * statements (PDF and CSV, with the bank's UTR) and GoKesari's tax invoices
 * for its fees. Shown once automated payouts or GoKesari invoicing has
 * produced anything, or while rule payouts is on.
 */
export async function ShopPayoutStatements({ shopId }: { shopId: string }) {
  const [rule, statements, invoices, notes] = await Promise.all([
    getRule("payouts"),
    listStatementsForShop(shopId, 30),
    listPlatformInvoices({ shopId, limit: 30 }),
    listPlatformNotes({ shopId, limit: 30 }),
  ]);
  if (!rule.enabled && statements.length === 0 && invoices.length === 0) return null;
  // The order-by-order table for the latest statements; older ones are in their PDF and CSV.
  const byOrder = new Map(await Promise.all(statements.slice(0, 8).map(async ({ item }) => [item.id, await statementOrders(item.id)] as const)));
  const days = rule.payoutDays.map((d) => ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"][d - 1]).join(" and ");
  return (
    <Section id="statements" title="Statements">
      <p className="mb-3 text-xs text-ink-500">
        Payouts every {days || `${rule.cycleDays} days`} to your verified bank account: delivered orders less commission, GST on GoKesari&apos;s fees, TCS and TDS, refunds and adjustments. Each statement is also emailed to you as PDF and CSV.
      </p>
      {statements.length === 0 ? (
        <EmptyState title="No payout statements yet." />
      ) : (
        <Card className="mb-4 divide-y divide-cream-100" data-testid="payout-statements">
          {statements.map(({ item, cycleStart, cycleEnd }) => (
            <div key={item.id} className="flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
              <div>
                <p className="font-medium text-ink-900">
                  {cycleStart} to {addDays(cycleEnd, -1)}
                </p>
                <p className="text-xs text-ink-500">
                  {item.utr ? `Paid · UTR ${item.utr}` : item.holdReason ? `On hold (${item.holdReason.toLowerCase().replace(/_/g, " ")})` : item.failureReason ?? ""}
                </p>
                <a className="inline-flex min-h-11 items-center text-xs font-medium text-kesari-700 hover:underline" href={`/api/payouts/statements/${item.id}`}>
                  Statement PDF
                </a>
                <span className="text-xs text-ink-500"> · </span>
                <a className="inline-flex min-h-11 items-center text-xs font-medium text-kesari-700 hover:underline" href={`/api/payouts/statements/${item.id}?format=csv`}>
                  CSV
                </a>
              </div>
              <div className="flex items-center gap-3">
                <StatusBadge status={item.status} />
                <span className="font-semibold">
                  <Money paise={item.amountPaise} />
                </span>
              </div>
              <OrderTable data={byOrder.get(item.id)} />
            </div>
          ))}
        </Card>
      )}
      {invoices.length > 0 ? (
        <>
          <h3 className="mb-2 text-sm font-semibold text-ink-900">GoKesari&apos;s invoices for its fees</h3>
          <Card className="divide-y divide-cream-100" data-testid="platform-invoices">
            {invoices.map(({ invoice }) => (
              <div key={invoice.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <a className="inline-flex min-h-11 items-center font-medium text-kesari-700 hover:underline" href={`/api/platform-invoices/${invoice.id}/pdf`}>
                  {invoice.invoiceNumber}
                </a>
                <span className="flex items-center gap-2 text-xs text-ink-500">
                  GST deducted from payout <Money paise={invoice.gstDeductedPaise} />
                  <span className="text-sm font-semibold text-ink-900">
                    <Money paise={invoice.totalPaise} />
                  </span>
                </span>
              </div>
            ))}
            {notes.map((n) => (
              <div key={n.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                <a className="inline-flex min-h-11 items-center font-medium text-kesari-700 hover:underline" href={`/api/platform-invoices/notes/${n.id}/pdf`}>
                  {n.kind === "CREDIT" ? "Credit" : "Debit"} note {n.noteNumber}
                </a>
                <Money paise={n.kind === "CREDIT" ? -n.totalPaise : n.totalPaise} />
              </div>
            ))}
          </Card>
        </>
      ) : null}
    </Section>
  );
}

const PAID_BY: Record<string, string> = { COD: "Cash to you", WALLET: "Wallet", ONLINE: "Online" };

function OrderTable({ data }: { data?: Awaited<ReturnType<typeof statementOrders>> }) {
  if (!data?.rows.length) return null;
  return (
    <details className="w-full">
      <summary className="min-h-11 cursor-pointer text-xs font-medium text-kesari-700">Orders in this payment ({data.rows.length})</summary>
      <div className="overflow-x-auto">
        <table className="w-full whitespace-nowrap text-right text-xs" data-testid="statement-orders">
          <thead className="text-ink-500">
            <tr>
              <th className="py-1 text-left font-normal">Order</th>
              <th className="px-2 font-normal">Paid by</th>
              <th className="px-2 font-normal">Received</th>
              <th className="px-2 font-normal">Delivery fee</th>
              <th className="px-2 font-normal">Goods</th>
              <th className="px-2 font-normal">Charges</th>
              <th className="px-2 font-normal">Delivery refunded</th>
              <th className="px-2 font-normal">Other</th>
              <th className="pl-2 font-normal">Your amount</th>
            </tr>
          </thead>
          <tbody>
            {data.rows.map((r) => (
              <tr key={r.orderId} className="border-t border-cream-100">
                <td className="py-1 text-left">{r.orderNumber}</td>
                <td className="px-2">{PAID_BY[r.paymentMethod] ?? r.paymentMethod}</td>
                <td className="px-2"><Money paise={r.receivedPaise} /></td>
                <td className="px-2"><Money paise={r.deliveryFeePaise} /></td>
                <td className="px-2"><Money paise={r.goodsPaise} /></td>
                <td className="px-2"><Money paise={r.chargesPaise} /></td>
                <td className="px-2"><Money paise={r.deliveryReturnedPaise} /></td>
                <td className="px-2"><Money paise={r.otherPaise} /></td>
                <td className="pl-2 font-semibold"><Money paise={r.netPaise} /></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {data.restPaise !== 0 ? (
        <p className="mt-1 text-xs text-ink-500">
          Other items not tied to an order: <Money paise={data.restPaise} />
        </p>
      ) : null}
    </details>
  );
}
