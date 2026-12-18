import { redirect } from "next/navigation";

import { ShopCategoriesAdmin } from "@/components/shop-categories-admin";
import { ShopTypeModules } from "@/components/shop-type-modules";
import { UnsavedChangesProvider } from "@/components/unsaved-changes-guard";
import { PageHeader } from "@/components/ui";
import { getCurrentUser } from "@/server/authz/guards";
import { listShopCategories, listUncategorisedShops } from "@/server/services/shop-categories";
import { categoryTypeSettings } from "@/server/services/shop-types";

export const metadata = { title: "Shop categories" };
export const dynamic = "force-dynamic";

export default async function ShopCategoriesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  if (user.role !== "OPERATOR" && user.role !== "ADMIN") redirect("/");
  const [categories, uncategorised, types] = await Promise.all([listShopCategories(), listUncategorisedShops(), categoryTypeSettings()]);

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Shop categories"
        description="What kind of business each shop runs (this list was also Shop types). Owners choose one or more per shop; you manage the list, the FSSAI rule and standard goods, and can assign categories to any shop."
      />
      <ShopTypeModules role={user.role} />
      <UnsavedChangesProvider>
        <ShopCategoriesAdmin
          categories={categories.map((c) => {
            const t = c.shopTypeKey ? types.get(c.shopTypeKey) : undefined;
            return {
              id: c.id,
              name: c.name,
              description: c.description,
              groupName: c.groupName,
              status: c.status,
              shopCount: c.shopCount,
              isFood: t?.isFood ?? false,
              standardGoods: [...(t?.standardGoods ?? [])],
              builtIn: t?.builtIn ?? false,
            };
          })}
          uncategorised={uncategorised}
        />
      </UnsavedChangesProvider>
    </div>
  );
}
