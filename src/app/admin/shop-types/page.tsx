import { redirect } from "next/navigation";

import { getCurrentUser } from "@/server/authz/guards";

export const dynamic = "force-dynamic";

/**
 * Owner 17-Dec-2026: shop type and shop category are one thing. Types (FSSAI rule, standard goods) are now
 * edited on Admin → Shop categories; this old address goes there. A guest is sent to sign-in first, like
 * every other admin page (guest QA TC-RBAC-002).
 */
export default async function ShopTypesPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  if (user.role !== "OPERATOR" && user.role !== "ADMIN") redirect("/");
  redirect("/admin/shop-categories");
}
