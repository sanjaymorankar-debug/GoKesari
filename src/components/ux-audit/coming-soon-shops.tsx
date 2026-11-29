import Link from "next/link";

import { shopTypeLabel } from "@/lib/shop-types";

import { NotifyMeButton } from "./notify-me-button";

export interface ComingSoonShop {
  id: string;
  slug: string;
  name: string;
  shopType: string;
  area: string | null;
  city: string;
  distanceKm: number | null;
}

/**
 * docs/ux-audit-2026-11 (A1): shops near the customer that have fewer than the visible-items
 * threshold. Not listed with the shops a customer can order from; shown here with Notify me.
 * The shop's own page still opens.
 */
export function ComingSoonShops({ shops, signedIn, compact = false }: { shops: readonly ComingSoonShop[]; signedIn: boolean; compact?: boolean }) {
  if (shops.length === 0) return null;
  const shown = compact ? shops.slice(0, 3) : shops;
  return (
    <section aria-labelledby="coming-soon-heading" data-testid="coming-soon-shops" className="rounded-[14px] border border-[#F1E4D6] bg-white p-3 sm:p-4">
      <h2 id="coming-soon-heading" className="text-base font-extrabold text-[#1C1917]">
        {shops.length} more shop{shops.length === 1 ? " is" : "s are"} setting up
      </h2>
      <p className="mt-0.5 text-sm text-[#57534E]">They are adding their products. Ask to be told when they are ready.</p>
      <ul className="mt-2 divide-y divide-[#F1E4D6]">
        {shown.map((s) => (
          <li key={s.id} className="flex min-h-14 items-center gap-3 py-2">
            <Link href={`/shops/${s.slug}`} className="min-w-0 flex-1">
              <span className="block truncate text-sm font-bold text-[#1C1917]">{s.name}</span>
              <span className="block truncate text-xs text-[#57534E]">
                {shopTypeLabel(s.shopType)} · {s.area || s.city}
                {s.distanceKm != null ? ` · ${s.distanceKm < 1 ? `${Math.round(s.distanceKm * 1000)} m` : `${s.distanceKm.toFixed(1)} km`}` : ""}
              </span>
            </Link>
            <NotifyMeButton shopId={s.id} signedIn={signedIn} />
          </li>
        ))}
      </ul>
      {compact && shops.length > shown.length ? (
        <Link href="/shops#coming-soon" className="mt-1 inline-flex min-h-11 items-center text-sm font-bold text-[#C2410C] hover:underline">
          See all {shops.length}
        </Link>
      ) : null}
    </section>
  );
}
