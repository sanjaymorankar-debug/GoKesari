"use client";

/**
 * My products → Deleted (owner 02-Dec-2026): the listings the owner deleted, hidden from customers and from
 * the other tabs. Pick one, several or all and restore them; they come back as they were.
 */
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Alert, Button, EmptyState } from "@/components/ui";
import { L, tr, type Lang } from "@/lib/board/i18n";
import type { DeletedListingRow } from "@/server/services/shop-product-setup";

const T = {
  none: L("No deleted products", "कोई हटाया गया उत्पाद नहीं", "हटवलेली उत्पादने नाहीत"),
  intro: L(
    "Deleted products are hidden from customers. Restore any of them to sell them again.",
    "हटाए गए उत्पाद ग्राहकों को नहीं दिखते। फिर से बेचने के लिए इन्हें वापस लाएँ।",
    "हटवलेली उत्पादने ग्राहकांना दिसत नाहीत. पुन्हा विकण्यासाठी ती परत आणा.",
  ),
  selectAll: L("Select all", "सभी चुनें", "सर्व निवडा"),
  selected: L("selected", "चुने गए", "निवडले"),
  clear: L("Clear selection", "चयन हटाएँ", "निवड काढा"),
  restore: L("Restore", "वापस लाएँ", "परत आणा"),
  restored: L("restored to your shop", "आपकी दुकान में वापस", "तुमच्या दुकानात परत"),
  deletedOn: L("Deleted", "हटाया", "हटवले"),
  failed: L("Could not restore the products.", "उत्पाद वापस नहीं आ सके।", "उत्पादने परत आणता आली नाहीत."),
} as const;

export function DeletedProducts({ shopId, rows, lang }: { shopId: string; rows: DeletedListingRow[]; lang: Lang }) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "success" | "danger"; text: string } | null>(null);

  if (rows.length === 0) return <EmptyState title={tr(T.none, lang)} />;
  const all = rows.every((r) => selected.has(r.shopProductId));
  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  async function restore() {
    setBusy(true);
    setMessage(null);
    try {
      const res = await fetch(`/api/shops/${shopId}/product-setup/listings/restore`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ shopProductIds: [...selected] }),
      });
      const json = await res.json().catch(() => null);
      if (!res.ok) throw new Error(json?.error?.message ?? tr(T.failed, lang));
      const n = json?.data?.restored ?? json?.restored ?? selected.size;
      setMessage({ tone: "success", text: `${n} ${tr(T.restored, lang)}` });
      setSelected(new Set());
      router.refresh();
    } catch (e) {
      setMessage({ tone: "danger", text: e instanceof Error ? e.message : tr(T.failed, lang) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-3" data-testid="deleted-products">
      <p className="text-sm text-ink-600">{tr(T.intro, lang)}</p>
      {message ? <Alert tone={message.tone}>{message.text}</Alert> : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex min-h-11 items-center gap-2 text-sm text-ink-700">
          <input
            type="checkbox"
            className="size-5 accent-kesari-600"
            checked={all}
            onChange={() => setSelected(all ? new Set() : new Set(rows.map((r) => r.shopProductId)))}
            data-testid="deleted-select-all"
          />
          {tr(T.selectAll, lang)} ({selected.size} / {rows.length} {tr(T.selected, lang)})
        </label>
        {selected.size > 0 ? (
          <>
            <Button className="min-h-11" disabled={busy} onClick={restore} data-testid="restore-selected">
              ↩ {tr(T.restore, lang)} ({selected.size})
            </Button>
            <button type="button" className="min-h-11 text-sm font-semibold text-kesari-800 underline" onClick={() => setSelected(new Set())}>
              {tr(T.clear, lang)}
            </button>
          </>
        ) : null}
      </div>
      <ul className="divide-y divide-cream-200 rounded-2xl border border-cream-200 bg-white">
        {rows.map((r) => (
          <li key={r.shopProductId}>
            <label className="flex min-h-14 cursor-pointer items-center gap-3 px-3 py-2">
              <input type="checkbox" className="size-5 accent-kesari-600" checked={selected.has(r.shopProductId)} onChange={() => toggle(r.shopProductId)} />
              {r.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element -- small thumbnail from mixed sources
                <img src={r.imageUrl} alt="" className="size-10 rounded object-cover" />
              ) : (
                <span className="size-10 rounded bg-cream-100" aria-hidden />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-ink-900">{[r.brandName, r.name].filter(Boolean).join(" · ")}</span>
                <span className="block text-xs text-ink-500">
                  {r.categoryName}
                  {r.pricePaise != null ? ` · ₹${(r.pricePaise / 100).toFixed(2)}` : ""} · {tr(T.deletedOn, lang)}{" "}
                  {new Date(r.deletedAt).toLocaleDateString("en-IN", { day: "2-digit", month: "short", year: "numeric", timeZone: "Asia/Kolkata" })}
                </span>
              </span>
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
