import { AskPriceButton } from "@/components/puja/ask-price-button";
import { SafeImage } from "@/components/safe-image";
import { Card } from "@/components/ui";
import { formatRupees } from "@/lib/board/format";
import { L, tr, type Lang } from "@/lib/board/i18n";
import { categoryEmoji } from "@/lib/board/product-look";
import type { ProductView } from "@/lib/shop-browse";

const POC = L("Price on confirmation", "कीमत पुष्टि पर", "किंमत खात्रीनंतर");

/** A loose or fresh puja item with no price yet: the shop confirms today's price, then it can be ordered. */
export function PriceOnConfirmationCard({
  product: p,
  signedIn,
  lang,
  view,
}: {
  product: {
    shopProductId: string;
    productName: string;
    categoryName: string;
    shopName: string;
    unit: string;
    imageUrl: string | null;
    mrpPaise?: number | null;
    nameHi?: string | null;
    nameMr?: string | null;
  };
  signedIn: boolean;
  lang: Lang;
  view: ProductView;
}) {
  const list = view === "list";
  const local = lang === "hi" ? p.nameHi : lang === "mr" ? p.nameMr : null;
  return (
    <Card className={`flex h-full p-2.5 ${list ? "gap-3 sm:p-3" : "flex-col sm:p-4"}`} data-testid="poc-card" data-product-name={p.productName} data-layout={view}>
      <SafeImage
        src={p.imageUrl}
        size="medium"
        alt={p.productName}
        fallbackEmoji={categoryEmoji(p.categoryName, p.productName)}
        className={
          list
            ? "h-20 w-20 shrink-0 rounded-lg bg-white object-contain p-1 text-4xl ring-1 ring-cream-100 sm:h-24 sm:w-24"
            : "mb-2 h-24 w-full rounded-lg bg-white object-contain p-1 ring-1 ring-cream-100 sm:mb-3 sm:h-32"
        }
      />
      <div className="flex min-w-0 flex-1 flex-col gap-2">
        <div className="min-w-0">
          <h3 className="line-clamp-3 break-words text-sm font-semibold text-ink-900">{local ?? p.productName}</h3>
          {local ? <p className="line-clamp-1 text-xs text-ink-600">{p.productName}</p> : null}
          <p className="text-xs text-ink-600">{p.shopName}</p>
        </div>
        <p className="mt-auto text-sm font-bold text-kesari-800" data-testid="poc-label">
          {tr(POC, lang)}
          {p.mrpPaise ? <span className="ml-1 text-xs font-normal text-ink-600">MRP {formatRupees(p.mrpPaise)}</span> : null}
        </p>
        <AskPriceButton shopProductId={p.shopProductId} signedIn={signedIn} unit={p.unit} />
      </div>
    </Card>
  );
}
