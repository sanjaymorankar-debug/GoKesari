/** One line of the admin "Delivery groups" change log: only what changed, old → new (docs/delivery-groups-2026-12). */
const LABELS: Record<string, string> = { name: "name", description: "description", customerFlatFeePaise: "customer fee", smallOrderMaxPaise: "actual cost up to", freeAbovePaise: "free above", shopCapBp: "shop pays up to", isActive: "active", groupId: "group" };

export function describeGroupChange(before: unknown, after: unknown, groupNames: ReadonlyMap<string, string>): string {
  const from = (before ?? {}) as Record<string, unknown>;
  const to = (after ?? {}) as Record<string, unknown>;
  const show = (key: string, value: unknown): string => {
    if (value == null || value === "") return key === "smallOrderMaxPaise" || key === "freeAbovePaise" || key === "shopCapBp" ? "off" : "none";
    if (key === "shopCapBp") return `${Number(value) / 100}%`;
    if (key.endsWith("Paise")) return `₹${Number(value) / 100}`;
    if (key === "isActive") return value ? "yes" : "no";
    if (key === "groupId") return groupNames.get(String(value)) ?? String(value);
    return String(value);
  };
  const changes = Object.keys(LABELS)
    .filter((key) => (key in from || key in to) && from[key] !== to[key])
    .map((key) => `${LABELS[key]} ${show(key, from[key])} → ${show(key, to[key])}`);
  return changes.join("; ") || "saved without a change";
}
