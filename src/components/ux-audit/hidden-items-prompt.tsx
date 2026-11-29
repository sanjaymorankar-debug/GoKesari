"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Icon } from "@/components/board/icons";

/**
 * docs/ux-audit-2026-11 (B / C7): on Seller Central home and My products — items customers
 * cannot see, and the one tap that fixes the stock-0 ones. Never changes anything by itself.
 */
export function HiddenItemsPrompt({ shopId, stockZero, needsPrice, canUndo }: { shopId: string; stockZero: number; needsPrice: number; canUndo: boolean }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  if (stockZero === 0 && needsPrice === 0 && !canUndo && !message) return null;

  async function post(payload: object, done: (data: { marked?: number; restored?: number }) => string) {
    setBusy(true);
    const res = await fetch(`/api/shops/${shopId}/hidden-items`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(payload) }).catch(() => null);
    const json = res ? await res.json().catch(() => null) : null;
    setBusy(false);
    setMessage(res?.ok ? done(json?.data ?? json ?? {}) : (json?.error?.message ?? "That did not work. Please try again."));
    router.refresh();
  }

  return (
    <section className="mb-4 space-y-2" aria-label="Items customers cannot see" data-testid="hidden-items-prompt">
      {stockZero > 0 ? (
        <div className="flex flex-wrap items-center gap-3 rounded-[14px] bg-[#1C1917] p-3 text-white">
          <Icon name="eye-off" size={24} className="shrink-0" />
          <p className="min-w-0 flex-1 text-sm font-semibold">
            {stockZero} item{stockZero === 1 ? " is" : "s are"} hidden from customers (stock 0). Mark {stockZero === 1 ? "it" : "them"} in stock?
          </p>
          <Link href="/shop/my-products?status=OUT_OF_STOCK" className="inline-flex min-h-11 items-center rounded-xl border border-white/40 px-3 text-sm font-bold">
            Review
          </Link>
          <button
            type="button"
            disabled={busy}
            onClick={() => post({ action: "markInStock" }, (d) => `${d.marked ?? 0} item${d.marked === 1 ? "" : "s"} marked in stock. Customers can order ${d.marked === 1 ? "it" : "them"} now.`)}
            className="inline-flex min-h-11 items-center rounded-xl bg-[#C2410C] px-4 text-sm font-bold text-white disabled:opacity-60"
            data-testid="mark-all-in-stock"
          >
            Mark all in stock
          </button>
        </div>
      ) : null}
      {needsPrice > 0 ? (
        <Link
          href="/shop/my-products?status=NEEDS_PRICE"
          className="flex min-h-12 items-center gap-3 rounded-[14px] border border-[#F1E4D6] bg-white px-3 text-sm font-semibold text-[#1C1917]"
          data-testid="needs-price-prompt"
        >
          <Icon name="tag" size={20} className="shrink-0 text-[#C2410C]" />
          <span className="min-w-0 flex-1">
            {needsPrice} item{needsPrice === 1 ? " needs" : "s need"} a price before customers can see {needsPrice === 1 ? "it" : "them"}
          </span>
          <Icon name="chevron-right" size={20} className="text-[#C2410C]" />
        </Link>
      ) : null}
      {message ? (
        <p role="status" className="rounded-xl bg-[#DCFCE7] px-3 py-2 text-sm font-medium text-[#166534]">
          {message}
        </p>
      ) : null}
      {canUndo ? (
        <button type="button" disabled={busy} onClick={() => post({ action: "undo" }, (d) => `Undone: ${d.restored ?? 0} item${d.restored === 1 ? "" : "s"} back as before.`)} className="inline-flex min-h-11 items-center text-sm font-bold text-[#C2410C] underline" data-testid="undo-mark-in-stock">
          Undo the last “mark in stock” (within 24 hours)
        </button>
      ) : null}
    </section>
  );
}
