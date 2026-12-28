"use client";

import Link from "next/link";
import { useEffect, useState } from "react";

import { AddProductPanel } from "@/components/add-product-panel";
import { Icon } from "@/components/board/icons";
import { L, tr, type Lang } from "@/lib/board/i18n";

const T = {
  add: L("Add product", "उत्पाद जोड़ें", "उत्पादन जोडा"),
  pick: L("Pick from catalogue", "कैटलॉग से चुनें", "कॅटलॉगमधून निवडा"),
} as const;

const HASH = "#add-product";

/**
 * The top of My products (docs/seller-dashboard-2026-12): two buttons. The form for a product of the
 * shop's own opens under them when asked for — here, or by a link ending in #add-product.
 */
export function AddProducts({ shopId, catalogueHref, lang }: { shopId: string; catalogueHref: string; lang: Lang }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const follow = () => {
      if (window.location.hash !== HASH) return;
      setOpen(true);
      document.getElementById("add-product")?.scrollIntoView();
    };
    follow();
    window.addEventListener("hashchange", follow);
    return () => window.removeEventListener("hashchange", follow);
  }, []);
  const close = () => {
    setOpen(false);
    // So the same link opens it again.
    if (window.location.hash === HASH) window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
  };

  return (
    <div id="add-product" className="scroll-mt-24 space-y-3" data-testid="add-single-product">
      <div className="grid grid-cols-2 gap-2 sm:flex">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => (open ? close() : setOpen(true))}
          className="inline-flex min-h-12 items-center justify-center gap-1.5 rounded-lg bg-kesari-700 px-4 text-sm font-bold text-white hover:bg-kesari-800"
          data-testid="add-product-open"
        >
          <Icon name="plus" size={20} /> {tr(T.add, lang)}
        </button>
        <Link href={catalogueHref} className="inline-flex min-h-12 items-center justify-center rounded-lg border border-slate-400 bg-white px-4 text-center text-sm font-bold text-ink-900 hover:bg-slate-50">
          {tr(T.pick, lang)}
        </Link>
      </div>
      {open ? <AddProductPanel shopId={shopId} applyPriceImmediately initialMode="new" onClose={close} /> : null}
    </div>
  );
}
