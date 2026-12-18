import { redirect } from "next/navigation";

/**
 * Owner 17-Dec-2026: shop type and shop category are one thing. Types (FSSAI rule, standard goods) are now
 * edited on Admin → Shop categories; this old address goes there.
 */
export default function ShopTypesPage() {
  redirect("/admin/shop-categories");
}
