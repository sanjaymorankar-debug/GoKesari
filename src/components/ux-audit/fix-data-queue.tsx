"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui";

const KIND_LABEL: Record<string, string> = {
  SHOP_NAME_CASE: "Shop name — capitals",
  SHOP_NAME_SPELLING: "Shop name — spelling",
  SHOP_NAME_ADDRESS: "Shop name — address inside",
  SHOP_CITY: "City from PIN code",
  SHOP_TYPE: "Shop category",
  PRODUCT_PACK_SIZE: "Pack size",
  PRODUCT_DUPLICATE: "Duplicate product",
  PRODUCT_PLACEHOLDER: "Placeholder item",
  BRAND_CASE: "Brand name casing",
};

export interface FixRow {
  id: string;
  kind: string;
  entityType: string;
  entityId: string;
  entityName: string;
  field: string;
  oldValue: unknown;
  newValue: unknown;
  reason: string;
  decidedAt: string | null;
}

const show = (v: unknown) => (v == null ? "—" : typeof v === "object" ? Object.values(v as object).filter((x) => x != null).join(" ") : String(v));

export function FixDataQueue({ view, counts, rows }: { view: "OPEN" | "APPLIED"; counts: Record<string, number>; rows: FixRow[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [packs, setPacks] = useState<Record<string, { qty: string; unit: string }>>({});

  async function act(payload: Record<string, unknown>, key: string) {
    setBusy(key);
    const res = await fetch("/api/admin/fix-data", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    setBusy(null);
    setMessage(res?.ok ? (payload.action === "scan" ? `${json?.data?.proposed ?? json?.proposed ?? 0} new fixes found.` : "Done.") : (json?.error?.message ?? "That did not work."));
    router.refresh();
  }

  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  return (
    <div className="space-y-4" data-testid="fix-data-queue">
      <div className="flex flex-wrap items-center gap-2">
        <Link href="/admin/fix-data" aria-current={view === "OPEN" ? "page" : undefined} className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold ${view === "OPEN" ? "bg-[#C2410C] text-white" : "border border-[#F1E4D6] bg-white"}`}>
          To check ({total})
        </Link>
        <Link href="/admin/fix-data?view=applied" aria-current={view === "APPLIED" ? "page" : undefined} className={`inline-flex min-h-11 items-center rounded-full px-4 text-sm font-semibold ${view === "APPLIED" ? "bg-[#C2410C] text-white" : "border border-[#F1E4D6] bg-white"}`}>
          Applied (undo)
        </Link>
        <Button variant="secondary" disabled={busy != null} onClick={() => act({ action: "scan" }, "scan")}>
          Check again now
        </Button>
        {message ? <span role="status" className="text-sm text-[#166534]">{message}</span> : null}
      </div>
      {view === "OPEN" && total > 0 ? (
        <p className="text-sm text-[#57534E]">{Object.entries(counts).map(([k, n]) => `${KIND_LABEL[k] ?? k}: ${n}`).join(" · ")}</p>
      ) : null}
      {rows.length === 0 ? <p className="rounded-[14px] border border-[#F1E4D6] bg-white p-4 text-sm">Nothing to check.</p> : null}
      <ul className="space-y-2">
        {rows.map((r) => (
          <li key={r.id} className="rounded-[14px] border border-[#F1E4D6] bg-white p-3" data-testid="fix-row" data-kind={r.kind}>
            <p className="text-xs font-bold uppercase tracking-wide text-[#9A3412]">{KIND_LABEL[r.kind] ?? r.kind}</p>
            <p className="mt-0.5 text-sm font-bold text-[#1C1917]">
              {r.entityType === "shop" ? <Link className="underline" href={`/admin/shops/${r.entityId}`}>{r.entityName}</Link> : r.entityName}
            </p>
            <p className="mt-1 text-sm text-[#57534E]">{r.reason}</p>
            <p className="mt-1 text-sm">
              <span className="text-[#57534E] line-through">{show(r.oldValue)}</span> → <strong>{r.kind === "PRODUCT_DUPLICATE" ? "merged into the older entry" : show(r.newValue)}</strong>
            </p>
            {view === "OPEN" ? (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                {r.kind === "PRODUCT_PACK_SIZE" ? (
                  <>
                    <input aria-label="Pack size" inputMode="numeric" className="min-h-11 w-24 rounded-lg border border-slate-300 px-2" value={packs[r.id]?.qty ?? ""} onChange={(e) => setPacks({ ...packs, [r.id]: { qty: e.target.value, unit: packs[r.id]?.unit ?? "g" } })} />
                    <select aria-label="Unit" className="min-h-11 rounded-lg border border-slate-300 px-2" value={packs[r.id]?.unit ?? "g"} onChange={(e) => setPacks({ ...packs, [r.id]: { qty: packs[r.id]?.qty ?? "", unit: e.target.value } })}>
                      {["g", "kg", "ml", "l", "pcs", "piece", "pack"].map((u) => <option key={u}>{u}</option>)}
                    </select>
                  </>
                ) : null}
                <Button
                  disabled={busy != null}
                  onClick={() => act({ action: "apply", id: r.id, ...(r.kind === "PRODUCT_PACK_SIZE" ? { value: { netQuantity: Number(packs[r.id]?.qty), netQuantityUnit: packs[r.id]?.unit ?? "g" } } : {}) }, r.id)}
                >
                  Apply
                </Button>
                <Button variant="secondary" disabled={busy != null} onClick={() => act({ action: "reject", id: r.id }, r.id)}>
                  Not needed
                </Button>
              </div>
            ) : (
              <div className="mt-2">
                <Button variant="secondary" disabled={busy != null} onClick={() => act({ action: "undo", id: r.id }, r.id)}>
                  Undo
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
