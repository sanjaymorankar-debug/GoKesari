/**
 * QA D-130: one rule for the role-gated Seller Central pages (finance, wallet, marketing, offers, product
 * import, cancellation fee). The active role decides, as before; but an owner who is acting in another role
 * (say as a customer) and holds a role that may open the page is no longer sent home without a word — he is
 * told why and offered the switch (/shop/switch-role). Someone holding no such role is refused as before.
 */
import { redirect } from "next/navigation";

import type { UserRole } from "@/server/db/schema";
import { listUserRoles } from "@/server/services/roles";

import { can, type Permission } from "./permissions";

export type SellerGateDecision = { kind: "allow" } | { kind: "switch"; role: UserRole } | { kind: "deny" };

/** Pure: may the active role open the page, or which held role could. */
export function sellerGateDecision(active: UserRole, held: readonly UserRole[], permission: Permission): SellerGateDecision {
  if (can(active, permission)) return { kind: "allow" };
  // The shop role first: that is the one Seller Central is for.
  const candidates = [...held].sort((a, b) => (a === "SHOP_OWNER" ? -1 : b === "SHOP_OWNER" ? 1 : 0));
  const role = candidates.find((r) => r !== active && can(r, permission));
  return role ? { kind: "switch", role } : { kind: "deny" };
}

/** The switch page's address for a decision; `next` is kept only when it is a Seller Central page. */
export function switchRoleHref(role: UserRole, next: string): string {
  const back = next.startsWith("/shop") && !next.startsWith("//") ? next : "/shop";
  return `/shop/switch-role?role=${encodeURIComponent(role)}&next=${encodeURIComponent(back)}`;
}

/** For a Seller Central page: returns when the active role may open it, else redirects (to the switch page or `deniedTo`). */
export async function requireSellerPagePermission(
  user: { id: string; role: UserRole },
  permission: Permission,
  page: string,
  deniedTo = "/",
): Promise<void> {
  if (can(user.role, permission)) return;
  const held = await listUserRoles(user.id).catch(() => [user.role]);
  const decision = sellerGateDecision(user.role, held, permission);
  if (decision.kind === "switch") redirect(switchRoleHref(decision.role, page));
  redirect(deniedTo);
}
