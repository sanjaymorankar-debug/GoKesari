import { cache } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { JsonLd } from "@/components/json-ld";
import { Card, PageHeader } from "@/components/ui";
import { tr } from "@/lib/board/i18n";
import { byCategory, parsePageNumber, productListPath } from "@/lib/product-list-pages";
import { pageMeta, placeName } from "@/lib/seo";
import { BROWSE_CHUNK } from "@/lib/shop-browse";
import { breadcrumbLd } from "@/lib/structured-data";
import { getBoardLang } from "@/server/board-lang";
import { listShopProductLinks } from "@/server/services/shop-browse";
import { getPublicShopBySlug } from "@/server/services/shops";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

/** The shop and one page of its products; null for an unknown shop or a page past the end. */
const load = cache(async (slug: string, page: number | null) => {
  const shop = page ? await getPublicShopBySlug(slug) : null;
  if (!shop || !page) return null;
  const list = await listShopProductLinks(shop.id, page);
  return list.items.length > 0 ? { shop, page, ...list } : null;
});

export async function generateMetadata({ params, searchParams }: Props) {
  const data = await load((await params).slug, parsePageNumber((await searchParams).page));
  if (!data) return { title: "Products", robots: { index: false, follow: true } };
  const { shop, page, pages, total } = data;
  const part = pages > 1 ? ` (page ${page} of ${pages})` : "";
  return pageMeta({
    path: productListPath(shop.slug, page),
    title: `All products at ${shop.name}${part}`,
    description: `The full list of ${total} products at ${shop.name}, ${placeName(shop)}, on GoKesari${part}.`,
    image: shop.logoUrl,
    // The shop page itself already shows a small shop's products.
    index: total > BROWSE_CHUNK,
  });
}

/**
 * docs/seo-2026-12: every product of a shop as plain links, for search engines and for anyone who
 * wants the whole list. Shopping stays on the shop's own page (docs/shop-one-page-2026-12).
 */
export default async function ShopProductListPage({ params, searchParams }: Props) {
  const [data, lang] = await Promise.all([params.then(async ({ slug }) => load(slug, parsePageNumber((await searchParams).page))), getBoardLang()]);
  if (!data) notFound();
  const { shop, page, pages, total, items } = data;
  const allProducts = tr({ en: "All products", hi: "सभी उत्पाद", mr: "सर्व उत्पादने" }, lang);

  return (
    <>
      <JsonLd
        nodes={[
          breadcrumbLd([
            { name: "Shops", path: "/shops" },
            { name: shop.name, path: `/shops/${shop.slug}` },
            { name: "All products", path: productListPath(shop.slug, page) },
          ]),
        ]}
      />
      <PageHeader
        title={`${allProducts} — ${shop.name}`}
        description={
          <Link prefetch={false} href={`/shops/${shop.slug}`} className="inline-flex min-h-11 items-center text-kesari-700 hover:underline">
            ← {tr({ en: "Search and order in the shop", hi: "दुकान में खोजें और ऑर्डर करें", mr: "दुकानात शोधा आणि ऑर्डर करा" }, lang)} ({total})
          </Link>
        }
      />
      <Card className="p-4 sm:p-6" data-testid="shop-product-links">
        {byCategory(items).map((group) => (
          <section key={group.name} className="mb-6 last:mb-0">
            <h2 className="mb-1 text-lg font-semibold text-ink-900">{group.name}</h2>
            <ul className="grid gap-x-6 sm:grid-cols-2 lg:grid-cols-3">
              {group.items.map((item) => (
                <li key={item.shopProductId}>
                  <Link prefetch={false} href={`/products/${item.productId}`} className="flex min-h-11 items-center break-words text-sm text-ink-800 hover:text-kesari-700 hover:underline">
                    {item.name}
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </Card>
      {pages > 1 ? (
        <nav aria-label={tr({ en: "Pages", hi: "पेज", mr: "पाने" }, lang)} className="mt-4 flex flex-wrap gap-2" data-testid="shop-product-pages">
          {Array.from({ length: pages }, (_, i) => i + 1).map((n) => (
            <Link
              key={n}
              prefetch={false}
              href={productListPath(shop.slug, n)}
              aria-current={n === page ? "page" : undefined}
              className={`inline-flex h-11 min-w-11 items-center justify-center rounded-xl border px-3 text-sm font-semibold ${n === page ? "border-kesari-700 bg-kesari-50 text-kesari-800" : "border-cream-200 bg-white text-ink-800"}`}
            >
              {n}
            </Link>
          ))}
        </nav>
      ) : null}
    </>
  );
}
