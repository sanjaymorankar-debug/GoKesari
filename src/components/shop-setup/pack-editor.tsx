"use client";

/**
 * docs/food-pack-sizes-2026-12: a food listing's packs on My products — tick the sizes sold
 * (250 g / 500 g / 1 kg), type each pack's price (blank = "Price coming soon" for customers)
 * and switch each pack In stock / Out of stock. Saved on its own (PUT …/listings/packs).
 * Each pack may name the photo customers see while it is picked (owner, 24-Dec-2026).
 */
import { useState } from "react";

import { postJson } from "@/components/save-changes-bar";
import { Button } from "@/components/ui";
import { STANDARD_PACKS, packLabelFor, type PackOption, type PackUnit } from "@/lib/pack-options";
import type { ListingRow } from "@/server/services/shop-product-setup";

interface PackDraft {
  grams: number;
  label: string;
  on: boolean;
  price: string;
  mrp: string;
  inStock: boolean;
  /** The listing photo shown for this pack (1 = first); 0 = the main photo. */
  photo: number;
}

/** Photo numbers offered per pack: a listing shows up to 5 photos. */
const PHOTO_CHOICES = [1, 2, 3, 4, 5];

const rupeesText = (paise: number | null | undefined) => (paise != null ? (paise / 100).toFixed(2).replace(/\.00$/, "") : "");

const unitOf = (packs: PackOption[] | null): PackUnit => packs?.[0]?.unit ?? "g";

function draftsOf(packs: PackOption[] | null): PackDraft[] {
  // The standard packs are weights: a product sold by volume or count lists only its own sizes.
  const standard = unitOf(packs) === "g" ? STANDARD_PACKS.map((p) => p.grams) : [];
  const grams = [...new Set([...standard, ...(packs ?? []).map((p) => p.grams)])].sort((a, b) => a - b);
  return grams.map((g) => {
    const p = packs?.find((x) => x.grams === g);
    return {
      grams: g,
      label: p?.label ?? packLabelFor(g),
      // A new pack listing starts with all three standard packs ticked.
      on: packs ? Boolean(p) : true,
      price: rupeesText(p?.pricePaise),
      mrp: rupeesText(p?.mrpPaise),
      inStock: p?.inStock ?? true,
      photo: p?.photo ?? 0,
    };
  });
}

function priceProblem(text: string): string | null {
  const t = text.trim();
  if (t === "") return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return "Enter a price above ₹0, or leave it blank.";
  if (Math.round(n * 100) !== Number((n * 100).toFixed(2))) return "At most 2 decimals.";
  return null;
}

function draftProblem(d: PackDraft): string | null {
  const wrong = priceProblem(d.price) ?? priceProblem(d.mrp);
  if (wrong) return wrong;
  return d.price.trim() && d.mrp.trim() && Number(d.price) > Number(d.mrp) ? "The price is above the MRP." : null;
}

export function PackEditor({
  shopId,
  row,
  onSaved,
  onCancel,
}: {
  shopId: string;
  row: Pick<ListingRow, "shopProductId" | "name" | "packOptions">;
  onSaved: (message: string) => void;
  /** Set while the product is not yet sold in packs (closes the box). */
  onCancel?: () => void;
}) {
  const [drafts, setDrafts] = useState(() => draftsOf(row.packOptions));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const chosen = drafts.filter((d) => d.on);
  const problem = chosen.length === 0 ? "Tick at least one pack size." : chosen.map(draftProblem).find(Boolean) ?? null;

  function change(grams: number, patch: Partial<PackDraft>) {
    setDrafts((list) => list.map((d) => (d.grams === grams ? { ...d, ...patch } : d)));
  }

  async function save(packs: PackDraft[] | null) {
    setBusy(true);
    setError(null);
    try {
      await postJson(`/api/shops/${shopId}/product-setup/listings/packs`, "PUT", {
        shopProductId: row.shopProductId,
        packs: packs
          ? packs.map((d) => ({
              grams: d.grams,
              unit: unitOf(row.packOptions),
              label: d.label,
              mrpPaise: d.mrp.trim() === "" ? null : Math.round(Number(d.mrp) * 100),
              pricePaise: d.price.trim() === "" ? null : Math.round(Number(d.price) * 100),
              inStock: d.inStock,
              photo: d.photo || null,
            }))
          : null,
      });
      onSaved(packs ? `${row.name}: packs saved` : `${row.name}: sold as one item again`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save the packs.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-xl border border-kesari-200 bg-kesari-50/40 p-3" data-testid="pack-editor">
      <p className="mb-2 text-sm font-semibold text-ink-900">Pack sizes — price and stock for each</p>
      <div className="space-y-2">
        {drafts.map((d) => (
          <div key={d.grams} className="grid grid-cols-2 sm:grid-cols-[6.5rem_minmax(0,1fr)_minmax(0,1fr)_auto_auto] items-center gap-2" data-testid="pack-editor-row" data-pack-grams={d.grams}>
            <label className="flex min-h-11 items-center gap-2 text-sm font-medium text-ink-900">
              <input type="checkbox" className="size-5 accent-kesari-600" checked={d.on} onChange={(e) => change(d.grams, { on: e.target.checked })} />
              {d.label}
            </label>
            <label className="min-w-0">
              <span className="sr-only">
                Price of {d.label} of {row.name} (₹)
              </span>
              <div className="flex items-center rounded-lg border-[1.5px] border-slate-400 bg-white focus-within:ring-4 focus-within:ring-kesari-300/70">
                <span className="pl-2 text-ink-600">₹</span>
                <input
                  inputMode="decimal"
                  disabled={!d.on}
                  value={d.price}
                  placeholder="Price later"
                  onChange={(e) => change(d.grams, { price: e.target.value })}
                  className="h-11 w-full min-w-0 rounded-lg bg-transparent px-2 text-base outline-none disabled:bg-slate-50"
                />
              </div>
              {d.on && draftProblem(d) ? <span className="text-xs text-red-700">{draftProblem(d)}</span> : null}
            </label>
            <label className="flex min-w-0 items-center rounded-lg border-[1.5px] border-slate-400 bg-white focus-within:ring-4 focus-within:ring-kesari-300/70">
              <span className="pl-2 text-xs text-ink-600">MRP</span>
              <input
                inputMode="decimal"
                disabled={!d.on}
                value={d.mrp}
                aria-label={`MRP of ${d.label} of ${row.name} (₹)`}
                onChange={(e) => change(d.grams, { mrp: e.target.value })}
                className="h-11 w-full min-w-0 rounded-lg bg-transparent px-2 text-base outline-none disabled:bg-slate-50"
              />
            </label>
            <button
              type="button"
              disabled={!d.on}
              role="switch"
              aria-checked={d.inStock}
              aria-label={`${d.label} of ${row.name} in stock`}
              onClick={() => change(d.grams, { inStock: !d.inStock })}
              className={`min-h-11 rounded-full px-3 text-xs font-bold ${
                d.inStock ? "bg-leaf-100 text-leaf-800" : "bg-red-100 text-red-800"
              } disabled:opacity-40`}
            >
              {d.inStock ? "In stock" : "Out of stock"}
            </button>
            <label className="flex min-h-11 items-center gap-1 text-xs text-ink-700">
              Photo
              <select
                disabled={!d.on}
                value={d.photo}
                aria-label={`Photo shown for ${d.label} of ${row.name}`}
                onChange={(e) => change(d.grams, { photo: Number(e.target.value) })}
                className="h-11 rounded-lg border-[1.5px] border-slate-400 bg-white px-2 text-sm disabled:bg-slate-50"
                data-testid="pack-editor-photo"
              >
                <option value={0}>Main</option>
                {PHOTO_CHOICES.map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
              </select>
            </label>
          </div>
        ))}
      </div>
      {error ? (
        <p className="mt-2 text-sm font-medium text-red-700" role="alert">
          {error}
        </p>
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" className="min-h-11" disabled={busy || problem != null} onClick={() => save(chosen)}>
          Save packs
        </Button>
        {onCancel ? (
          <Button size="sm" variant="secondary" className="min-h-11" disabled={busy} onClick={onCancel}>
            Cancel
          </Button>
        ) : (
          <Button size="sm" variant="ghost" className="min-h-11" disabled={busy} onClick={() => save(null)}>
            Sell as one item instead
          </Button>
        )}
      </div>
      {problem && chosen.length === 0 ? <p className="mt-1 text-xs text-ink-600">{problem}</p> : null}
    </div>
  );
}
