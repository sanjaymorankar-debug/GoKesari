"use client";

/** Admin editor for the three delivery groups, shop-type mapping, per-shop overrides and the change log. */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Button, Card, EmptyState, inputClass } from "@/components/ui";

interface Group { id: string; name: string; description: string; customerFlatFeePaise: number; isActive: boolean }
interface TypeRow { key: string; label: string; groupId: string | null }

const rupees = (paise: number) => (paise / 100).toString();

export function DeliveryGroupsAdmin(props: {
  enabled: boolean;
  platformFeePaise: number;
  groups: Group[];
  shopTypes: TypeRow[];
  overrides: { shopId: string; shopName: string; groupId: string }[];
  unmapped: { id: string; name: string; shopType: string }[];
  shops: { id: string; name: string }[];
  log: { when: string; entity: string; change: string; by: string }[];
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [edit, setEdit] = useState<Record<string, { name: string; description: string; fee: string }>>(
    Object.fromEntries(props.groups.map((g) => [g.id, { name: g.name, description: g.description, fee: rupees(g.customerFlatFeePaise) }])),
  );
  const [overrideShop, setOverrideShop] = useState(props.shops[0]?.id ?? "");
  const [overrideGroup, setOverrideGroup] = useState(props.groups[0]?.id ?? "");
  const groupName = (id: string | null) => props.groups.find((g) => g.id === id)?.name ?? "— (falls back to group 1)";

  async function put(body: unknown) {
    setBusy(true);
    setError(null);
    const res = await fetch("/api/admin/delivery-groups", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    setBusy(false);
    if (!res.ok) {
      const payload = await res.json().catch(() => null);
      setError(payload?.error?.message ?? "Could not save.");
      return;
    }
    router.refresh();
  }

  return (
    <div className="space-y-4">
      {error ? <Alert tone="danger">{error}</Alert> : null}
      <Alert tone={props.enabled ? "success" : "warning"}>
        {props.enabled ? "The scheme is ON for new orders." : "The scheme is OFF: customers still pay each shop's own delivery fee and no platform fee. Orders already placed are never recalculated."} Platform fee: ₹{rupees(props.platformFeePaise)} per order.
      </Alert>

      <Card className="space-y-3 p-4">
        <h2 className="text-base font-semibold">Groups and customer delivery fee</h2>
        {props.groups.map((g) => (
          <div key={g.id} className="grid gap-2 border-b border-cream-200 pb-3 sm:grid-cols-[1fr_2fr_9rem_auto] sm:items-end" data-testid={`group-${g.id}`}>
            <label className="block text-xs text-ink-600">
              Group name
              <input className={inputClass} value={edit[g.id].name} onChange={(e) => setEdit({ ...edit, [g.id]: { ...edit[g.id], name: e.target.value } })} />
            </label>
            <label className="block text-xs text-ink-600">
              Description
              <input className={inputClass} value={edit[g.id].description} onChange={(e) => setEdit({ ...edit, [g.id]: { ...edit[g.id], description: e.target.value } })} />
            </label>
            <label className="block text-xs text-ink-600">
              Customer fee (₹)
              <input className={inputClass} inputMode="decimal" value={edit[g.id].fee} onChange={(e) => setEdit({ ...edit, [g.id]: { ...edit[g.id], fee: e.target.value } })} />
            </label>
            <Button
              aria-label={`Save ${edit[g.id].name}`}
              disabled={busy}
              onClick={() => void put({ action: "group", id: g.id, name: edit[g.id].name, description: edit[g.id].description, customerFlatFeePaise: Math.round(Number(edit[g.id].fee) * 100) })}
            >
              Save
            </Button>
          </div>
        ))}
      </Card>

      <Card className="space-y-2 p-4">
        <h2 className="text-base font-semibold">Shop categories → group</h2>
        {props.shopTypes.map((t) => (
          <div key={t.key} className="flex items-center justify-between gap-3 text-sm">
            <span>{t.label}</span>
            <select
              className={inputClass + " max-w-[16rem]"}
              aria-label={`Group for ${t.label}`}
              value={t.groupId ?? ""}
              disabled={busy}
              onChange={(e) => e.target.value && void put({ action: "shopType", shopType: t.key, groupId: e.target.value })}
            >
              <option value="">{groupName(null)}</option>
              {props.groups.filter((g) => g.isActive).map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </div>
        ))}
      </Card>

      <Card className="space-y-2 p-4">
        <h2 className="text-base font-semibold">Unmapped shops</h2>
        {props.unmapped.length === 0 ? (
          <EmptyState title="Every shop is mapped" />
        ) : (
          <>
            <p className="text-sm text-amber-800">These shops fall back to “{groupName("DAILY_NEEDS")}” until their shop category or the shop is mapped.</p>
            <ul className="text-sm" data-testid="unmapped-shops">
              {props.unmapped.map((s) => (
                <li key={s.id}>{s.name} — {s.shopType}</li>
              ))}
            </ul>
          </>
        )}
      </Card>

      <Card className="space-y-3 p-4">
        <h2 className="text-base font-semibold">Per-shop override</h2>
        <div className="flex flex-wrap gap-2">
          <select className={inputClass + " max-w-xs"} aria-label="Shop" value={overrideShop} onChange={(e) => setOverrideShop(e.target.value)}>
            {props.shops.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select className={inputClass + " max-w-xs"} aria-label="Group" value={overrideGroup} onChange={(e) => setOverrideGroup(e.target.value)}>
            {props.groups.filter((g) => g.isActive).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
          <Button disabled={busy || !overrideShop} onClick={() => void put({ action: "override", shopId: overrideShop, groupId: overrideGroup })}>Set override</Button>
        </div>
        {props.overrides.map((o) => (
          <div key={o.shopId} className="flex items-center justify-between text-sm">
            <span>{o.shopName} → {groupName(o.groupId)}</span>
            <Button variant="secondary" disabled={busy} onClick={() => void put({ action: "override", shopId: o.shopId, groupId: null })}>Remove</Button>
          </div>
        ))}
      </Card>

      <Card className="space-y-1 p-4">
        <h2 className="text-base font-semibold">Change log (IST)</h2>
        {props.log.length === 0 ? <p className="text-sm text-ink-600">No changes yet.</p> : null}
        {props.log.map((l, i) => (
          <p key={i} className="text-xs text-ink-700">{l.when} · {l.entity}: {l.change} · by {l.by}</p>
        ))}
      </Card>
    </div>
  );
}
