import { asc, desc, eq, inArray } from "drizzle-orm";
import { redirect } from "next/navigation";

import { DeliveryGroupsAdmin } from "@/components/admin/delivery-groups-admin";
import { PageHeader } from "@/components/ui";
import { describeGroupChange } from "@/lib/delivery-group-log";
import { SHOP_TYPES } from "@/lib/shop-types";
import { getCurrentUser } from "@/server/authz/guards";
import { db } from "@/server/db";
import { auditLogs, shopTypes, shops, users } from "@/server/db/schema";
import { getDeliveryFeeConfig, listGroups, listOverrides, listShopTypeMappings, listUnmappedShops } from "@/server/services/delivery-groups";

export const metadata = { title: "Delivery groups" };
export const dynamic = "force-dynamic";

const ISTF = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: false });

/** Admin only: the three delivery groups, their shop types, per-shop overrides, unmapped shops and the change log. */
export default async function DeliveryGroupsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/signin");
  if (user.role !== "ADMIN") redirect("/");
  const [groups, mappings, overrides, unmapped, config, customTypes, shopList, log] = await Promise.all([
    listGroups(),
    listShopTypeMappings(),
    listOverrides(),
    listUnmappedShops(),
    getDeliveryFeeConfig(),
    db.select({ key: shopTypes.key, label: shopTypes.label }).from(shopTypes).where(eq(shopTypes.status, "ACTIVE")),
    db.select({ id: shops.id, name: shops.name }).from(shops).where(inArray(shops.status, ["APPROVED"])).orderBy(asc(shops.name)),
    db
      .select({ action: auditLogs.action, entityId: auditLogs.entityId, previousValue: auditLogs.previousValue, newValue: auditLogs.newValue, createdAt: auditLogs.createdAt, byName: users.name, byEmail: users.email })
      .from(auditLogs)
      .leftJoin(users, eq(users.id, auditLogs.actorId))
      .where(inArray(auditLogs.action, ["delivery_group.updated", "delivery_group.shop_type_mapped", "delivery_group.shop_overridden"]))
      .orderBy(desc(auditLogs.createdAt))
      .limit(30),
  ]);
  const types = new Map<string, string>(SHOP_TYPES.map((t) => [t.key, t.label]));
  for (const t of customTypes) types.set(t.key, t.label);
  const groupNames = new Map(groups.map((g) => [g.id, g.name]));
  const shopNames = new Map(shopList.map((s) => [s.id, s.name]));
  const entityName = (id: string | null) => (id ? (groupNames.get(id) ?? types.get(id) ?? shopNames.get(id) ?? id) : "");
  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <PageHeader
        title="Delivery groups"
        description="Each shop type belongs to one group; the group sets how the delivery cost (by distance) is split between the customer and the shop. Override a single shop below. Switch the whole scheme on in Business rules → deliveryFees (platform fee and quote lock live there)."
      />
      <DeliveryGroupsAdmin
        enabled={config.enabled}
        platformFeePaise={config.platformFeePaise}
        groups={groups.map((g) => ({ id: g.id, name: g.name, description: g.description, customerFlatFeePaise: g.customerFlatFeePaise, smallOrderMaxPaise: g.smallOrderMaxPaise, freeAbovePaise: g.freeAbovePaise, shopCapBp: g.shopCapBp, isActive: g.isActive }))}
        shopTypes={[...types].map(([key, label]) => ({ key, label, groupId: mappings.find((m) => m.shopType === key)?.groupId ?? null }))}
        overrides={overrides.map((o) => ({ shopId: o.shopId, shopName: o.shopName, groupId: o.groupId }))}
        unmapped={unmapped.map((u) => ({ id: u.id, name: u.name, shopType: u.shopType }))}
        shops={shopList}
        log={log.map((l) => ({
          when: ISTF.format(l.createdAt) + " IST",
          entity: entityName(l.entityId),
          change: describeGroupChange(l.previousValue, l.newValue, groupNames),
          by: l.byName ?? l.byEmail ?? "system",
        }))}
      />
    </div>
  );
}
