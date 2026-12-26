import { CategoryFinder } from "@/components/category-finder";
import { PageHeader } from "@/components/ui";
import { listShopTypeThumbnails } from "@/server/services/category-thumbnails";
import { listShopTypes } from "@/server/services/shop-types";
import { pageMeta } from "@/lib/seo";

export const metadata = pageMeta({
  path: "/categories",
  title: "Shop categories",
  description:
    "Find local shops by category on GoKesari: grocery, food, puja samagri, stationery, home needs, services and consultants near you.",
});

/** Directory of all supported shop types (requirement §6, §7). */
export default async function CategoriesPage() {
  const [shopTypes, thumbnails] = await Promise.all([listShopTypes(), listShopTypeThumbnails()]);
  return (
    <>
      <PageHeader title="Shop categories" description={`${shopTypes.length} shop types you can find and shop from.`} />
      <CategoryFinder types={shopTypes.map((t) => ({ key: t.key, label: t.label, goods: [...t.standardGoods], imageUrl: thumbnails.get(t.key) ?? null }))} />
    </>
  );
}
