import Link from "next/link";

import { Icon } from "@/components/board/icons";

/**
 * docs/ux-audit-2026-11 (onboarding step 6 / C8): until the shop has the items customers need to
 * see it, Seller Central's first card says how many are missing and offers the three ways to add.
 */
export function FirstProductsCard({ have, need }: { have: number; need: number }) {
  if (have >= need) return null;
  const left = need - have;
  return (
    <section className="mb-4 rounded-[14px] border border-[#F1E4D6] bg-white p-4" aria-labelledby="first-products-title" data-testid="first-products-card">
      <p className="text-xs font-bold uppercase tracking-wide text-[#9A3412]">Step 6 of 7</p>
      <h2 id="first-products-title" className="mt-0.5 text-lg font-extrabold text-[#1C1917]">
        Add your first products
      </h2>
      <p className="mt-1 text-sm text-[#57534E]">
        Customers see your shop once it has {need} items they can order. You have {have} — add {left} more.
      </p>
      <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#FFF8F1]" aria-hidden>
        <div className="h-full rounded-full bg-[#166534]" style={{ width: `${Math.round((have / need) * 100)}%` }} />
      </div>
      <div className="mt-3 grid gap-2 sm:grid-cols-3">
        <Link href="/shop/product-categories" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl bg-[#C2410C] px-4 text-sm font-bold text-white" data-testid="first-products-pick">
          <Icon name="clipboard-check" size={20} />
          Pick from the list
        </Link>
        <Link href="/shop/photo-listing" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#C2410C] px-4 text-sm font-bold text-[#C2410C]">
          <Icon name="camera" size={20} />
          Snap a product
        </Link>
        <Link href="/shop/my-products" className="inline-flex min-h-12 items-center justify-center gap-2 rounded-xl border border-[#C2410C] px-4 text-sm font-bold text-[#C2410C]">
          <Icon name="upload" size={20} />
          Upload Excel
        </Link>
      </div>
    </section>
  );
}
