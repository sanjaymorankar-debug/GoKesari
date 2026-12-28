/**
 * docs/close-old-orders-2026-12 (flag close_old_orders_enabled): on Seller Central → Orders, the shop's open
 * orders placed more than a day ago, each with Mark completed / Reject. Renders nothing when the flag is off or
 * there are none.
 */
import Link from "next/link";

import { CloseOldOrder } from "@/components/close-old-order";
import { Card, Money } from "@/components/ui";
import { tr, type Lang } from "@/lib/board/i18n";
import { closeOldOrdersOn, isPrepaid, listOldOpenOrdersForShop } from "@/server/services/old-orders";
import { ORDER_STATUS_LABELS } from "@/server/services/orders";

export async function OldOpenOrders({ shopId, lang }: { shopId: string; lang: Lang }) {
  if (!(await closeOldOrdersOn())) return null;
  const rows = await listOldOpenOrdersForShop(shopId).catch(() => []);
  if (rows.length === 0) return null;
  const L3 = (en: string, hi: string, mr: string) => tr({ en, hi, mr }, lang);
  return (
    <details className="mb-4" data-testid="old-open-orders" open={rows.length <= 3}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 text-sm font-semibold text-amber-900">
        {L3("Old open orders", "पुराने खुले ऑर्डर", "जुन्या उघड्या ऑर्डर")} ({rows.length}) —{" "}
        {L3("more than a day old: close them", "एक दिन से पुराने: इन्हें बंद करें", "एक दिवसापेक्षा जुन्या: त्या बंद करा")}
      </summary>
      <div className="mt-2 space-y-2">
        {rows.map((o) => (
          <Card key={o.id} className="p-3">
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <Link href={`/shop/orders?q=${encodeURIComponent(o.orderNumber)}`} className="font-semibold text-ink-900 hover:underline">
                {o.orderNumber}
              </Link>
              <span className="text-ink-600">
                {ORDER_STATUS_LABELS[o.status]} ·{" "}
                {o.createdAt.toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })} · <Money paise={o.totalPaise} />
                {isPrepaid(o) ? ` · ${L3("paid", "भुगतान हो चुका", "पैसे भरले")}` : ""}
              </span>
            </div>
            <CloseOldOrder orderId={o.id} orderNumber={o.orderNumber} side="SHOP" paid={isPrepaid(o)} lang={lang} />
          </Card>
        ))}
      </div>
    </details>
  );
}
